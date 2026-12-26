//! 备份的落点:应用自己的 Documents,在系统「文件」应用里就是「我的 iPhone › 朱简」那个文件夹
//! (`UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`)。不用挑、不要授权 —— 前端那半在 `ios/src/saf.ts`。
//!
//! 前端只给裸文件名,路径都由这里拼(同安卓那条桥的闸)。
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use zhujian_mobile::BackupOutbox;

/// 一次最多给前端多少份(同安卓那条桥)。
const SHOWN: usize = 200;

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().document_dir().map_err(|e| e.to_string())
}

fn bare(name: &str) -> Result<&str, String> {
    if name.is_empty() || name.starts_with('.') || name.contains(['/', '\0']) {
        return Err(format!("这不是一个文件名:「{name}」"));
    }
    Ok(name)
}

/// 做好的那一份从中转区放进文件夹。同一块盘上的改名:要么整份在新地方,要么还在原处。
#[tauri::command]
pub fn ios_backup_put(app: AppHandle, name: String) -> Result<(), String> {
    let from = Path::new(&app.state::<BackupOutbox>().0).join(bare(&name)?);
    let to = folder(&app)?.join(&name);
    if to.exists() {
        return Err(format!("文件夹里已经有一份同名的:「{name}」"));
    }
    fs::rename(from, to).map_err(|e| e.to_string())
}

/// 拷一份回中转区来验:那边验完就删,文件夹里这份不动(APFS 上拷贝只是多记一笔,不占地方)。
#[tauri::command]
pub fn ios_backup_fetch(app: AppHandle, name: String) -> Result<String, String> {
    let copy = format!("verify-{}.zjbak", ulid::Ulid::new());
    fs::copy(folder(&app)?.join(bare(&name)?), Path::new(&app.state::<BackupOutbox>().0).join(&copy)).map_err(|e| e.to_string())?;
    Ok(copy)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    doc_id: String,
    name: String,
    bytes: u64,
    ms: u64,
    from_ledger: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct List {
    items: Vec<Item>,
    truncated: bool,
    other_count: usize,
    other_saturated: bool,
    scanned: usize,
    scan_truncated: bool,
}

/// 文件夹里有什么,新的在前。`all` = 连不像备份的也列出来。
#[tauri::command]
pub fn ios_backup_list(app: AppHandle, all: bool) -> Result<List, String> {
    let mut items = vec![];
    let mut other_count = 0;
    let mut scanned = 0;
    for f in fs::read_dir(folder(&app)?).map_err(|e| e.to_string())? {
        let f = f.map_err(|e| e.to_string())?;
        let meta = f.metadata().map_err(|e| e.to_string())?;
        let name = f.file_name().to_string_lossy().into_owned();
        // 点开头的是系统自己的(「文件」应用删掉的东西就进 `.Trash`)
        if !meta.is_file() || name.starts_with('.') {
            continue;
        }
        scanned += 1;
        if !name.ends_with(".zjbak") {
            other_count += 1;
            if !all {
                continue;
            }
        }
        let ms = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        items.push(Item { doc_id: name.clone(), name, bytes: meta.len(), ms, from_ledger: false });
    }
    items.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| b.name.cmp(&a.name)));
    let truncated = items.len() > SHOWN;
    items.truncate(SHOWN);
    Ok(List { items, truncated, other_count, other_saturated: false, scanned, scan_truncated: false })
}
