fn main() {
    // 核心库按 16 KB 对齐(#132):内存页 16 KB 的手机上,按 4 KB 对齐的库只能以兼容模式跑,Google Play 2027-02-01 起也不收。
    // NDK r28 起这是默认,r27 及更低要自己给 —— 写在这里,出来的包就不看那台电脑装的是哪一版。
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,common-page-size=16384");
    }
    tauri_build::build()
}
