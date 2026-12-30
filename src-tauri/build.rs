use std::env;
use std::fs;
use std::path::{Path, PathBuf};

const APP_MANIFEST: &str = r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
</assembly>
"#;

fn main() {
    // En cuanto T-002 genere `src-tauri/icons/icon.ico` con la marca oficial,
    // tauri-build lo usará automáticamente sin pasar por el icono provisional.
    let branded_icon = Path::new("icons/icon.ico");
    if branded_icon.exists() {
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(APP_MANIFEST)),
        )
        .expect("failed to run tauri-build");
        return;
    }

    // Placeholder solo para que `cargo check`/`cargo build` funcionen antes de T-002.
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR not set"));
    let placeholder = out_dir.join("netdock-placeholder.ico");
    fs::write(&placeholder, placeholder_ico()).expect("failed to write placeholder icon");

    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(APP_MANIFEST)
        .window_icon_path(&placeholder);

    tauri_build::try_build(
        tauri_build::Attributes::new().windows_attributes(windows),
    )
    .expect("failed to run tauri-build");
}

/// Genera un ICO 16x16 de 32 bits válido en `OUT_DIR` (no se versiona).
fn placeholder_ico() -> Vec<u8> {
    const SIZE: usize = 16;
    let xor_size = SIZE * SIZE * 4;
    let and_size = SIZE * 4;
    let image_size = 40 + xor_size + and_size;

    let mut ico = Vec::with_capacity(22 + image_size);

    // ICONDIR
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());

    // ICONDIRENTRY
    ico.push(SIZE as u8);
    ico.push(SIZE as u8);
    ico.push(0);
    ico.push(0);
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&32u16.to_le_bytes());
    ico.extend_from_slice(&(image_size as u32).to_le_bytes());
    ico.extend_from_slice(&22u32.to_le_bytes());

    // BITMAPINFOHEADER
    ico.extend_from_slice(&40u32.to_le_bytes());
    ico.extend_from_slice(&(SIZE as i32).to_le_bytes());
    ico.extend_from_slice(&((SIZE * 2) as i32).to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&32u16.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());
    ico.extend_from_slice(&(xor_size as u32).to_le_bytes());
    ico.extend_from_slice(&0i32.to_le_bytes());
    ico.extend_from_slice(&0i32.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());
    ico.extend_from_slice(&0u32.to_le_bytes());

    // Píxeles BGRA (azul eléctrico NetDock)
    for _ in 0..(SIZE * SIZE) {
        ico.extend_from_slice(&[0xF6, 0x82, 0x3B, 0xFF]);
    }

    // Máscara AND vacía
    ico.resize(ico.len() + and_size, 0);

    ico
}
