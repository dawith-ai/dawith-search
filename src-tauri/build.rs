// Windows·Linux 와 Mac 은 버전을 따로 올린다(OPERATIONS.md '배포').
//   Windows·Linux: tauri.conf.json   Mac: tauri.macos.conf.json
// 앱이 스스로 알리는 버전도 설치 파일과 같도록 여기서 읽어 넘긴다.
fn main() {
    let mac = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    let path = if mac { "tauri.macos.conf.json" } else { "tauri.conf.json" };
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=tauri.macos.conf.json");
    let text = std::fs::read_to_string(path).expect("read the Tauri config");
    let config: serde_json::Value = serde_json::from_str(&text).expect("parse the Tauri config");
    let version = config["version"].as_str().expect("version in the Tauri config");
    println!("cargo:rustc-env=DAWITH_APP_VERSION={version}");
    tauri_build::build()
}
