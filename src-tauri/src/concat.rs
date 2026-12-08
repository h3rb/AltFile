use crate::paths;
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Instant;
use tauri::Emitter;

#[derive(Serialize)]
pub struct ConcatTools {
    ffmpeg: Option<String>,
    ffprobe: Option<String>,
}

fn find_tool(name: &str) -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let override_key = if name == "ffmpeg" {
        "ALTFE_FFMPEG"
    } else {
        "ALTFE_FFPROBE"
    };
    if let Some(value) = std::env::var_os(override_key) {
        let candidate = PathBuf::from(value);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join(&exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(&exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    #[cfg(windows)]
    {
        let mut dirs: Vec<PathBuf> = Vec::new();
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Microsoft/WinGet/Links"));
        }
        if let Some(program_data) = std::env::var_os("ProgramData") {
            dirs.push(PathBuf::from(program_data).join("chocolatey/bin"));
        }
        if let Some(home) = std::env::var_os("USERPROFILE") {
            dirs.push(PathBuf::from(home).join("scoop/shims"));
        }
        dirs.push(PathBuf::from("C:/ffmpeg/bin"));
        for dir in dirs {
            let candidate = dir.join(&exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[tauri::command]
pub fn concat_available() -> ConcatTools {
    ConcatTools {
        ffmpeg: find_tool("ffmpeg").map(|path| paths::text(&path)),
        ffprobe: find_tool("ffprobe").map(|path| paths::text(&path)),
    }
}

struct Probe {
    duration: f64,
    has_audio: bool,
    has_video: bool,
    width: u32,
    height: u32,
    fps: String,
}

fn probe(ffprobe: &Path, path: &Path) -> Result<Probe, String> {
    let output = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| format!("Could not run ffprobe: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "Could not read “{}”: {}",
            path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let json: Value =
        serde_json::from_slice(&output.stdout).map_err(|error| format!("Unexpected ffprobe output: {error}"))?;
    let streams = json["streams"].as_array().cloned().unwrap_or_default();
    let mut has_audio = false;
    let mut has_video = false;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut fps = String::new();
    for stream in &streams {
        match stream["codec_type"].as_str() {
            Some("audio") => has_audio = true,
            Some("video") => {
                let attached = stream["disposition"]["attached_pic"].as_u64().unwrap_or(0) == 1;
                if attached {
                    continue;
                }
                has_video = true;
                if width == 0 {
                    width = stream["width"].as_u64().unwrap_or(0) as u32;
                    height = stream["height"].as_u64().unwrap_or(0) as u32;
                    fps = stream["r_frame_rate"]
                        .as_str()
                        .filter(|value| *value != "0/0" && !value.is_empty())
                        .unwrap_or("30")
                        .to_string();
                }
            }
            _ => {}
        }
    }
    let fallback = streams
        .iter()
        .filter_map(|stream| stream["duration"].as_str().and_then(|d| d.parse::<f64>().ok()))
        .fold(0.0, f64::max);
    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|d| d.parse::<f64>().ok())
        .filter(|d| *d > 0.0)
        .unwrap_or(fallback);
    Ok(Probe {
        duration,
        has_audio,
        has_video,
        width,
        height,
        fps,
    })
}

fn even(value: u32) -> u32 {
    let clamped = value.max(2);
    clamped - clamped % 2
}

struct VideoTarget {
    width: u32,
    height: u32,
    fps: String,
}

fn video_target(probes: &[Probe], quality: &str) -> Result<VideoTarget, String> {
    let first = probes.iter().find(|probe| probe.has_video).ok_or("No video stream was found in the selection")?;
    let cap = match quality {
        "low" => 480.0,
        "medium" => 720.0,
        _ => 0.0,
    };
    let mut width = first.width.max(2);
    let mut height = first.height.max(2);
    if cap > 0.0 && height as f64 > cap {
        width = ((width as f64) * cap / (height as f64)).round() as u32;
        height = cap as u32;
    }
    Ok(VideoTarget {
        width: even(width),
        height: even(height),
        fps: first.fps.clone(),
    })
}

fn audio_codec_args(ext: &str, quality: &str) -> Result<Vec<String>, String> {
    let bitrate = |fallback: &str| -> String {
        if quality.ends_with('k') && quality.len() > 1 && quality[..quality.len() - 1].chars().all(|c| c.is_ascii_digit()) {
            quality.to_string()
        } else if quality.chars().all(|c| c.is_ascii_digit()) && !quality.is_empty() {
            format!("{quality}k")
        } else {
            fallback.to_string()
        }
    };
    let ogg_quality = || -> String {
        match quality {
            "q3" => "3".to_string(),
            "q7" => "7".to_string(),
            _ => "5".to_string(),
        }
    };
    let args = match ext {
        "mp3" => vec!["-c:a".into(), "libmp3lame".into(), "-b:a".into(), bitrate("192k")],
        "m4a" => vec!["-c:a".into(), "aac".into(), "-b:a".into(), bitrate("192k")],
        "aac" => vec!["-c:a".into(), "aac".into(), "-b:a".into(), bitrate("192k")],
        "ogg" => vec!["-c:a".into(), "libvorbis".into(), "-q:a".into(), ogg_quality()],
        "opus" => vec!["-c:a".into(), "libopus".into(), "-b:a".into(), bitrate("128k")],
        "flac" => vec!["-c:a".into(), "flac".into(), "-compression_level".into(), "5".into()],
        "wav" => vec!["-c:a".into(), "pcm_s16le".into()],
        _ => return Err(format!("Unsupported audio target: {ext}")),
    };
    Ok(args)
}

fn video_codec_args(ext: &str, quality: &str) -> Result<Vec<String>, String> {
    let crf = match quality {
        "low" => "28",
        "medium" => "23",
        _ => "18",
    };
    let args = match ext {
        "mp4" | "mov" | "mkv" => vec![
            "-c:v".into(),
            "libx264".into(),
            "-preset".into(),
            "veryfast".into(),
            "-crf".into(),
            crf.into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
        ],
        "webm" => vec![
            "-c:v".into(),
            "libvpx-vp9".into(),
            "-crf".into(),
            match quality {
                "low" => "42".into(),
                "medium" => "36".into(),
                _ => "30".into(),
            },
            "-b:v".into(),
            "0".into(),
            "-c:a".into(),
            "libopus".into(),
            "-b:a".into(),
            "128k".into(),
        ],
        _ => return Err(format!("Unsupported video target: {ext}")),
    };
    Ok(args)
}

fn muxer_for(ext: &str) -> Option<&'static str> {
    match ext {
        "mp3" => Some("mp3"),
        "m4a" => Some("ipod"),
        "aac" => Some("adts"),
        "ogg" => Some("ogg"),
        "opus" => Some("opus"),
        "flac" => Some("flac"),
        "wav" => Some("wav"),
        "mp4" | "mov" => Some("mp4"),
        "mkv" => Some("matroska"),
        "webm" => Some("webm"),
        _ => None,
    }
}

struct ProgressCtx {
    app: tauri::AppHandle,
    total_ms: u64,
    last_emit: Instant,
}

impl ProgressCtx {
    fn emit(&mut self, done_ms: u64, force: bool) {
        if force || self.last_emit.elapsed().as_millis() >= 120 {
            self.last_emit = Instant::now();
            let _ = self.app.emit(
                "op:progress",
                serde_json::json!({
                    "op": "concat",
                    "done": done_ms.min(self.total_ms),
                    "total": self.total_ms,
                }),
            );
        }
    }
}

fn run_concat(app: tauri::AppHandle, paths_in: Vec<String>, output: String, kind: String, quality: String) -> Result<(), String> {
    if paths_in.len() < 2 {
        return Err("Concatenation needs at least two files".into());
    }
    let ffmpeg = find_tool("ffmpeg").ok_or("ffmpeg was not found. Place ffmpeg.exe next to AltFile, or install ffmpeg.")?;
    let ffprobe = find_tool("ffprobe").ok_or("ffprobe was not found. Place ffprobe.exe next to AltFile, or install ffmpeg.")?;
    let inputs: Vec<PathBuf> = paths_in.iter().map(|value| paths::expand(value)).collect();
    for input in &inputs {
        if !input.is_file() {
            return Err(format!("“{}” no longer exists", paths::text(input)));
        }
    }
    let out = paths::expand(&output);
    let ext = paths::ext_of(&out.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let muxer = muxer_for(&ext).ok_or_else(|| format!("Unsupported target type: {ext}"))?;
    let parent = out.parent().ok_or("The output folder is invalid")?;
    let temp = parent.join(format!(
        ".altfe-concat-{}-{}.{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
        ext
    ));

    let video_mode = kind == "video";
    let mut probes = Vec::with_capacity(inputs.len());
    for input in &inputs {
        let probed = probe(&ffprobe, input)?;
        if video_mode && !probed.has_video {
            return Err(format!(
                "“{}” has no video stream",
                input.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()
            ));
        }
        if !video_mode && !probed.has_audio {
            return Err(format!(
                "“{}” has no audio stream",
                input.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()
            ));
        }
        probes.push(probed);
    }
    let total_ms = (probes.iter().map(|probe| probe.duration.max(0.0)).sum::<f64>() * 1000.0) as u64;

    let mut graph = String::new();
    let mut concat_inputs = String::new();
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-nostdin".into(),
        "-y".into(),
        "-progress".into(),
        "pipe:1".into(),
    ];
    for input in &inputs {
        args.push("-i".into());
        args.push(paths::text(input));
    }

    if video_mode {
        let target = video_target(&probes, &quality)?;
        for (index, probed) in probes.iter().enumerate() {
            graph.push_str(&format!(
                "[{index}:v:0]fps={fps},scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1[v{index}];",
                fps = target.fps,
                w = target.width,
                h = target.height,
            ));
            if probed.has_audio {
                graph.push_str(&format!(
                    "[{index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{index}];"
                ));
            } else {
                graph.push_str(&format!(
                    "anullsrc=r=48000:cl=stereo,atrim=duration={duration},asetpts=PTS-STARTPTS[a{index}];",
                    duration = probed.duration.max(0.01)
                ));
            }
            concat_inputs.push_str(&format!("[v{index}][a{index}]"));
        }
        graph.push_str(&format!("{concat_inputs}concat=n={n}:v=1:a=1[outv][outa]", n = probes.len()));
        args.push("-filter_complex".into());
        args.push(graph);
        args.push("-map".into());
        args.push("[outv]".into());
        args.push("-map".into());
        args.push("[outa]".into());
        args.extend(video_codec_args(&ext, &quality)?);
        if ext == "mp4" || ext == "mov" {
            args.push("-movflags".into());
            args.push("+faststart".into());
        }
    } else {
        for index in 0..probes.len() {
            graph.push_str(&format!(
                "[{index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{index}];"
            ));
            concat_inputs.push_str(&format!("[a{index}]"));
        }
        graph.push_str(&format!("{concat_inputs}concat=n={n}:v=0:a=1[outa]", n = probes.len()));
        args.push("-filter_complex".into());
        args.push(graph);
        args.push("-map".into());
        args.push("[outa]".into());
        args.push("-vn".into());
        args.extend(audio_codec_args(&ext, &quality)?);
    }
    args.push("-f".into());
    args.push(muxer.into());
    args.push(paths::text(&temp));

    let mut child = Command::new(&ffmpeg)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start ffmpeg: {error}"))?;
    let stderr = child.stderr.take().expect("piped stderr");
    let tail_thread = std::thread::spawn(move || {
        let mut tail: Vec<String> = Vec::new();
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if line.trim().is_empty() {
                continue;
            }
            tail.push(line);
            if tail.len() > 12 {
                tail.remove(0);
            }
        }
        tail.join("\n")
    });
    let mut progress = ProgressCtx {
        app,
        total_ms,
        last_emit: Instant::now(),
    };
    let stdout = child.stdout.take().expect("piped stdout");
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        if let Some(value) = line.strip_prefix("out_time_us=") {
            if let Ok(us) = value.trim().parse::<u64>() {
                progress.emit(us / 1000, false);
            }
        } else if let Some(value) = line.strip_prefix("out_time_ms=") {
            if let Ok(ms) = value.trim().parse::<u64>() {
                progress.emit(ms / 1000, false);
            }
        }
    }
    let status = child.wait().map_err(|error| format!("ffmpeg stopped unexpectedly: {error}"))?;
    let tail = tail_thread.join().unwrap_or_default();
    if !status.success() {
        let _ = std::fs::remove_file(&temp);
        let message = tail.lines().last().unwrap_or("ffmpeg failed").trim().to_string();
        return Err(if message.is_empty() { "ffmpeg failed".into() } else { message });
    }
    progress.emit(total_ms, true);
    if out.exists() {
        std::fs::remove_file(&out).map_err(|error| format!("Could not replace the existing file: {error}"))?;
    }
    std::fs::rename(&temp, &out).map_err(|error| {
        let _ = std::fs::remove_file(&temp);
        format!("Could not move the result into place: {error}")
    })?;
    Ok(())
}

#[tauri::command]
pub async fn concat_media(
    app: tauri::AppHandle,
    paths: Vec<String>,
    output: String,
    kind: String,
    quality: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || run_concat(app, paths, output, kind, quality))
        .await
        .map_err(|error| format!("Concatenation stopped: {error}"))?
}
