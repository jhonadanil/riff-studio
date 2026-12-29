fn main() {
    // ONNX Runtime (separación de pistas) enlaza DirectML aunque solo se use el procesador. Con
    // carga diferida no hace falta esa DLL: ni repartirla ni depender de la versión de Windows.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rustc-link-arg-bins=/DELAYLOAD:DirectML.dll");
        println!("cargo:rustc-link-arg-bins=delayimp.lib");
    }
    println!("cargo:rerun-if-changed=synccam");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("sony");
    let status = std::process::Command::new("dotnet")
        .args([
            "publish",
            "synccam",
            "-c",
            "Release",
            "-r",
            "win-x64",
            "--self-contained",
            "true",
            "-p:UseSharedCompilation=false",
            "-o",
        ])
        .arg(&out)
        .arg("--artifacts-path")
        .arg(out.join("build"))
        .status()
        .expect("SyncCam necesita el SDK .NET 10");
    assert!(status.success(), "No se pudo compilar SyncCam");
    let dest = format!(
        "binaries/riff-synccam-{}.exe",
        std::env::var("TARGET").unwrap()
    );
    std::fs::copy(out.join("riff-synccam.exe"), dest).unwrap();
    tauri_build::build()
}
