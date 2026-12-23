#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod aurora;
mod iatfm;
mod ivao;
mod store;
mod sharing;
use std::sync::Mutex;
use store::{Layout, Settings, Store};
use tauri::{AppHandle, State};

type Receiver = Mutex<Option<tauri::async_runtime::JoinHandle<()>>>;
#[tauri::command]
fn load_board(store: State<Store>) -> Result<(Settings, Layout), String> {
    let settings: Settings = store.load("settings.json").map_err(|e| e.to_string())?;
    Ok((
        if settings.valid() {
            settings
        } else {
            Settings::default()
        },
        store.load("layout.json").map_err(|e| e.to_string())?,
    ))
}
#[tauri::command]
fn save_settings(store: State<Store>, settings: Settings) -> Result<(), String> {
    if !settings.valid() {
        return Err("Configuration invalide".into());
    }
    store
        .save("settings.json", &settings)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn save_layout(store: State<Store>, layout: Layout) -> Result<(), String> {
    store
        .save("layout.json", &layout)
        .map_err(|e| e.to_string())
}
#[tauri::command]
fn connect(
    app: AppHandle,
    receiver: State<Receiver>,
    session: u32,
    host: String,
    port: u16,
    native: bool,
) {
    let mut slot = receiver.lock().unwrap();
    if let Some(task) = slot.take() {
        task.abort();
    }
    *slot = Some(tauri::async_runtime::spawn(aurora::receive(
        app, session, host, port, native,
    )));
}
#[cfg(windows)]
fn play_wav() -> bool {
    #[link(name = "winmm")]
    extern "system" {
        fn PlaySoundA(sound: *const u8, module: *mut std::ffi::c_void, flags: u32) -> i32;
    }
    const SND_MEMORY: u32 = 4;
    const SND_NODEFAULT: u32 = 2;
    static WAV: &[u8] = include_bytes!("../hor.wav");
    // SAFETY: SND_MEMORY reads the embedded RIFF data, valid for the entire
    // synchronous call. The module handle is unused for in-memory audio.
    unsafe {
        PlaySoundA(
            WAV.as_ptr(),
            std::ptr::null_mut(),
            SND_MEMORY | SND_NODEFAULT,
        ) != 0
    }
}

#[tauri::command]
async fn strip_sound() -> Result<(), String> {
    #[cfg(windows)]
    if tauri::async_runtime::spawn_blocking(play_wav)
        .await
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }
    Err("Lecture de hor.wav impossible".into())
}

#[cfg(all(test, windows))]
#[test]
#[ignore = "Joue le son sur la sortie audio Windows"]
fn test_strip_sound() {
    assert!(play_wav());
}

fn main() {
    tauri::Builder::default()
        .manage(Store::profile().expect("Profil utilisateur"))
        .manage(Receiver::default())
        .manage(sharing::Sharing::default())
        .invoke_handler(tauri::generate_handler![
            sharing::share,
            sharing::publish,
            strip_sound,
            aurora::traffic_action,
            iatfm::forecast,
            ivao::ivao_plans,
            ivao::request_ssr,
            load_board,
            save_settings,
            save_layout,
            connect
        ])
        .run(tauri::generate_context!())
        .expect("Démarrage du tableau");
}
