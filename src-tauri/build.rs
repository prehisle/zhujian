fn main() {
  // tauri-build 只盯配置、不盯图标:不写这一行,换了图标以后在本机接着编,嵌进 exe 的还是旧的那份,一声不吭。
  println!("cargo:rerun-if-changed=icons/icon.ico");
  tauri_build::build()
}
