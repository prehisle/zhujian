//! 日志另存一份到盘上(`--log-dir`,#144)。境内那台的日志依法要留满六个月,而容器里那份换一次版就没了。
//! 一天一个文件(`syncd-2027-01-12.log`,按 UTC 分天)。境外那台不用它,那边 journald 管着。

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::mpsc::{channel, sync_channel, Receiver, SyncSender};
use std::sync::Mutex;

use time::{Date, Duration};

/// 超过这么多天的删掉(境内版隐私政策写的「超过一年的删掉」就是它)。
const KEEP_DAYS: i64 = 366;
/// 一天最多写这么多。有人狂连狂断时行数没有上限,而它和登记表住同一块 1 GiB 的盘:
/// 盘写满了,登记表也落不了盘。
const DAY_MAX: u64 = 2 << 20;
const _: () = assert!((KEEP_DAYS as u64 + 1) * DAY_MAX < 800 << 20);

/// 还没写进盘的,最多攒这么多行。
const QUEUE: usize = 1024;

/// 写盘在自己的线程里:写日志的人常攥着登记表那把锁,盘卡一下不许把同步一起卡住。
struct Keeper {
    lines: SyncSender<(Date, String)>,
    /// 写盘那条线程退了,这头就断。
    done: Receiver<()>,
}

static KEPT: Mutex<Option<Keeper>> = Mutex::new(None);

/// 从现在起日志也往这个目录里写一份。
pub fn keep_log_in(dir: PathBuf) -> io::Result<()> {
    let mut log = DayLog::open(dir, time::OffsetDateTime::now_utc().date())?;
    let (lines, queued) = sync_channel::<(Date, String)>(QUEUE);
    let (alive, done) = channel::<()>();
    std::thread::Builder::new().name("day-log".into()).spawn(move || {
        let _alive = alive;
        for (day, line) in queued {
            if let Err(e) = log.write(day, &line) {
                eprintln!("ERROR 有一行没能存进 --log-dir:{e}");
            }
        }
    })?;
    *KEPT.lock().unwrap() = Some(Keeper { lines, done });
    Ok(())
}

/// 交一行(带换行符)去存;`false` = 盘跟不上,这一行没存。没开就什么都不做。
pub(crate) fn keep(day: Date, line: String) -> bool {
    KEPT.lock().unwrap().as_ref().is_none_or(|k| k.lines.try_send((day, line)).is_ok())
}

/// 停机前把还在路上的几行写完;盘卡死了至多等两秒,别拖着不退。
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) fn finish() {
    let kept = KEPT.lock().unwrap().take();
    if let Some(Keeper { lines, done }) = kept {
        drop(lines);
        let _ = done.recv_timeout(std::time::Duration::from_secs(2));
    }
}

struct DayLog {
    dir: PathBuf,
    day: Date,
    file: File,
    /// 这一天还能写多少字节。
    left: u64,
}

fn name_of(day: Date) -> String {
    format!("syncd-{day}.log")
}

impl DayLog {
    /// 打开这一天的文件(有就接着写),顺手删掉太老的。
    fn open(dir: PathBuf, day: Date) -> io::Result<Self> {
        fs::create_dir_all(&dir)?;
        let file = OpenOptions::new().create(true).append(true).open(dir.join(name_of(day)))?;
        let left = DAY_MAX.saturating_sub(file.metadata()?.len());
        let oldest = name_of(day - Duration::days(KEEP_DAYS));
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            // 名字定长 ⇒ 按字面比就是按日子比。不是自己写的文件一概不碰。
            let name = entry.file_name();
            let ours = name.to_str().filter(|n| {
                n.len() == oldest.len() && n.starts_with("syncd-") && n.ends_with(".log")
            });
            if ours.is_some_and(|n| n < oldest.as_str()) {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(Self { dir, day, file, left })
    }

    fn write(&mut self, day: Date, line: &str) -> io::Result<()> {
        if day != self.day {
            *self = Self::open(self.dir.clone(), day)?;
        }
        if self.left == 0 {
            return Ok(());
        }
        self.left = self.left.saturating_sub(line.len() as u64);
        let full = "今天写满了,后面的只在标准输出里\n";
        self.file.write_all(if self.left > 0 { line } else { full }.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(n: i64) -> Date {
        Date::from_ordinal_date(2027, 1).unwrap() + Duration::days(n)
    }

    fn fresh(name: &str) -> PathBuf {
        let dir = crate::test_temp::dir().join(name);
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn read(dir: &std::path::Path, n: i64) -> String {
        fs::read_to_string(dir.join(name_of(day(n)))).unwrap()
    }

    #[test]
    fn each_day_gets_its_own_file_and_a_restart_appends() {
        let dir = fresh("day-log-days");
        let mut log = DayLog::open(dir.clone(), day(0)).unwrap();
        log.write(day(0), "甲\n").unwrap();
        log.write(day(1), "乙\n").unwrap();
        drop(log);
        DayLog::open(dir.clone(), day(1)).unwrap().write(day(1), "重启之后\n").unwrap();
        assert_eq!((read(&dir, 0), read(&dir, 1)), ("甲\n".into(), "乙\n重启之后\n".into()));
        assert!(dir.join("syncd-2027-01-01.log").exists(), "名字按 UTC 日子取");
    }

    /// 满一年的才删;隔天那一刻就删,不等重启;别人的文件不碰。
    #[test]
    fn only_our_own_files_older_than_a_year_go_away() {
        let dir = fresh("day-log-old");
        let mut log = DayLog::open(dir.clone(), day(0)).unwrap();
        log.write(day(1), "第二天\n").unwrap();
        for other in ["syncd-2020-01-01.bak", "other-2020-01-01.log", "syncd.log"] {
            fs::write(dir.join(other), "别人的").unwrap();
        }
        let names = || {
            let mut v: Vec<_> = fs::read_dir(&dir)
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .filter(|n| n.starts_with("syncd-2027") || n.starts_with("syncd-2028"))
                .collect();
            v.sort();
            v
        };
        log.write(day(KEEP_DAYS), "满一年\n").unwrap();
        assert_eq!(names(), [name_of(day(0)), name_of(day(1)), name_of(day(KEEP_DAYS))]);
        log.write(day(KEEP_DAYS + 1), "又一天\n").unwrap();
        assert_eq!(names(), [name_of(day(1)), name_of(day(KEEP_DAYS)), name_of(day(KEEP_DAYS + 1))]);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 6, "别人的三个还在");
    }

    /// 停机前排着队的都得写完。
    #[test]
    fn finish_waits_for_what_is_still_queued() {
        let dir = fresh("day-log-finish");
        keep_log_in(dir.clone()).unwrap();
        for n in 0..800 {
            assert!(keep(day(0), format!("排队 {n}\n")));
        }
        finish();
        assert_eq!(read(&dir, 0).matches("排队 ").count(), 800);
    }

    #[test]
    fn a_flood_fills_one_day_only() {
        let dir = fresh("day-log-flood");
        let mut log = DayLog::open(dir.clone(), day(0)).unwrap();
        let line = format!("{}\n", "x".repeat(1023));
        for _ in 0..DAY_MAX / 1024 + 50 {
            log.write(day(0), &line).unwrap();
        }
        let written = || read(&dir, 0).matches(&line).count() as u64 * 1024;
        assert_eq!((written(), read(&dir, 0).matches("写满了").count()), (DAY_MAX - 1024, 1));
        // 当天重启也不再接着灌。
        drop(log);
        let mut log = DayLog::open(dir.clone(), day(0)).unwrap();
        for _ in 0..50 {
            log.write(day(0), &line).unwrap();
        }
        assert_eq!(written(), DAY_MAX - 1024);
        log.write(day(1), "第二天照常\n").unwrap();
        assert_eq!(read(&dir, 1), "第二天照常\n");
    }
}
