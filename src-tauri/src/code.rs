use crate::{fsops, paths};
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;

const MAX_BYTES: u64 = 512 * 1024;
const MAX_SYMBOLS: usize = 12;
const MAX_INCLUDES: usize = 60;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Symbol {
    pub kind: String,
    pub name: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CodeSummary {
    pub language: String,
    pub ext: String,
    pub lines: u64,
    pub truncated: bool,
    pub symbols: Vec<Symbol>,
    pub includes: Vec<String>,
}

pub fn language(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "c" => "C",
        "h" => "C/C++",
        "cpp" | "cc" | "cxx" | "c++" | "hpp" | "hxx" | "hh" | "h++" | "inl" | "ipp" => "C++",
        "m" | "mm" => "Objective-C",
        "asm" | "s" => "Assembly",
        "bas" | "bi" | "frm" | "cls" => "Basic",
        "sql" => "SQL",
        "js" | "mjs" | "cjs" | "jsx" => "JavaScript",
        "ts" | "tsx" | "mts" | "cts" => "TypeScript",
        "html" | "htm" | "xhtml" | "shtml" => "HTML",
        "css" | "scss" | "sass" | "less" => "CSS",
        "md" | "markdown" => "Markdown",
        "txt" | "log" => "Text",
        "py" => "Python",
        "rs" => "Rust",
        "go" => "Go",
        "java" => "Java",
        "cs" => "C#",
        "rb" => "Ruby",
        "php" => "PHP",
        "lua" => "Lua",
        "sh" | "bash" | "zsh" => "Shell",
        "ps1" | "psm1" => "PowerShell",
        "bat" | "cmd" => "Batch",
        "kt" | "kts" => "Kotlin",
        "swift" => "Swift",
        "scala" => "Scala",
        "r" => "R",
        "pl" | "pm" => "Perl",
        "pas" | "pp" => "Pascal",
        "f" | "f90" | "f95" | "for" => "Fortran",
        "vb" | "vbs" => "Visual Basic",
        _ => return None,
    })
}

pub fn summarize(path: &Path) -> Option<CodeSummary> {
    let name = path.file_name()?.to_string_lossy().into_owned();
    let ext = paths::ext_of(&name);
    let language = language(&ext)?;
    let head = fsops::read_text_head(path, MAX_BYTES).ok()?;
    if head.binary {
        return None;
    }
    Some(analyze(language, &ext, &head.text, head.truncated))
}

#[tauri::command]
pub async fn code_summary(path: String) -> Option<CodeSummary> {
    let target = paths::canonical(&paths::expand(&path));
    tauri::async_runtime::spawn_blocking(move || summarize(&target))
        .await
        .ok()
        .flatten()
}

fn analyze(language: &str, ext: &str, text: &str, truncated: bool) -> CodeSummary {
    let mut symbols = Vec::new();
    let mut seen = HashSet::new();

    match language {
        "C" | "C/C++" => {
            if language == "C/C++" {
                collect(class_re(), text, "object", &[], &mut symbols, &mut seen);
            }
            collect(
                c_func_re(),
                text,
                "function",
                &CONTROL_WORDS,
                &mut symbols,
                &mut seen,
            );
            if symbols.len() < 4 {
                collect(
                    c_struct_re(),
                    text,
                    "struct",
                    &[],
                    &mut symbols,
                    &mut seen,
                );
            }
            if (symbols.len() < 4 && ext == "h") || symbols.is_empty() {
                collect(
                    c_proto_re(),
                    text,
                    "decl",
                    &CONTROL_WORDS,
                    &mut symbols,
                    &mut seen,
                );
            }
        }
        "C++" => {
            collect(class_re(), text, "object", &[], &mut symbols, &mut seen);
            collect(
                c_func_re(),
                text,
                "function",
                &CONTROL_WORDS,
                &mut symbols,
                &mut seen,
            );
        }
        "Objective-C" => {
            collect(
                objc_type_re(),
                text,
                "object",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                objc_method_re(),
                text,
                "method",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Assembly" => {
            collect(
                asm_proc_re(),
                text,
                "procedure",
                &[],
                &mut symbols,
                &mut seen,
            );
            if symbols.len() < 4 {
                collect(
                    asm_label_re(),
                    text,
                    "label",
                    &ASM_LABEL_SKIP,
                    &mut symbols,
                    &mut seen,
                );
            }
        }
        "Basic" => {
            collect(
                basic_sub_re(),
                text,
                "subroutine",
                &[],
                &mut symbols,
                &mut seen,
            );
            if symbols.is_empty() {
                for cap in basic_label_re().captures_iter(text).take(MAX_SYMBOLS) {
                    if let Some(name) = cap.get(1) {
                        add_symbol(&mut symbols, &mut seen, "label", name.as_str());
                    }
                }
            }
        }
        "SQL" => {
            for cap in sql_object_re().captures_iter(text) {
                let Some(kind) = cap.get(1) else { continue };
                let Some(name) = cap.get(2) else { continue };
                let kind = kind.as_str().to_lowercase();
                add_symbol(&mut symbols, &mut seen, &kind, name.as_str());
            }
        }
        "JavaScript" | "TypeScript" => {
            collect(js_class_re(), text, "class", &[], &mut symbols, &mut seen);
            collect(
                js_func_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                js_arrow_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Python" => {
            collect(
                py_class_re(),
                text,
                "class",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                py_def_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Rust" => {
            collect(
                rust_type_re(),
                text,
                "object",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                rust_fn_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Go" => {
            collect(
                go_type_re(),
                text,
                "object",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                go_func_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Java" | "C#" | "Kotlin" | "Swift" | "Scala" | "Dart" | "Groovy" | "Visual Basic" => {
            collect(
                typed_class_re(),
                text,
                "object",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                function_word_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
            if symbols.len() < 4 {
                collect(
                    method_re(),
                    text,
                    "method",
                    &CONTROL_WORDS,
                    &mut symbols,
                    &mut seen,
                );
            }
        }
        "PHP" => {
            collect(
                php_class_re(),
                text,
                "class",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                function_word_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Ruby" => {
            collect(
                ruby_type_re(),
                text,
                "object",
                &[],
                &mut symbols,
                &mut seen,
            );
            collect(
                ruby_def_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "Lua" => collect(
            lua_func_re(),
            text,
            "function",
            &[],
            &mut symbols,
            &mut seen,
        ),
        "Shell" => {
            collect(
                shell_func_re(),
                text,
                "function",
                &CONTROL_WORDS,
                &mut symbols,
                &mut seen,
            );
            collect(
                shell_kw_re(),
                text,
                "function",
                &[],
                &mut symbols,
                &mut seen,
            );
        }
        "PowerShell" => collect(
            ps_func_re(),
            text,
            "function",
            &[],
            &mut symbols,
            &mut seen,
        ),
        "Batch" => collect(
            batch_label_re(),
            text,
            "label",
            &BATCH_LABEL_SKIP,
            &mut symbols,
            &mut seen,
        ),
        "Pascal" => collect(
            pascal_re(),
            text,
            "function",
            &[],
            &mut symbols,
            &mut seen,
        ),
        "Fortran" => collect(
            fortran_re(),
            text,
            "subroutine",
            &[],
            &mut symbols,
            &mut seen,
        ),
        "R" => collect(r_func_re(), text, "function", &[], &mut symbols, &mut seen),
        "Perl" => collect(
            perl_sub_re(),
            text,
            "function",
            &[],
            &mut symbols,
            &mut seen,
        ),
        "CSS" => collect(
            css_selector_re(),
            text,
            "selector",
            &CSS_SELECTOR_SKIP,
            &mut symbols,
            &mut seen,
        ),
        "HTML" => {
            if let Some(cap) = html_title_re().captures(text) {
                if let Some(title) = cap.get(1) {
                    add_symbol(&mut symbols, &mut seen, "title", &strip_tags(title.as_str()));
                }
            }
            for cap in html_heading_re().captures_iter(text).take(MAX_SYMBOLS) {
                if let Some(heading) = cap.get(1) {
                    add_symbol(
                        &mut symbols,
                        &mut seen,
                        "heading",
                        &strip_tags(heading.as_str()),
                    );
                }
            }
        }
        "Markdown" => collect(
            md_heading_re(),
            text,
            "heading",
            &[],
            &mut symbols,
            &mut seen,
        ),
        _ => {}
    }

    if symbols.is_empty() && matches!(language, "Text" | "Markdown") {
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            add_symbol(&mut symbols, &mut seen, "line", line);
            if symbols.len() >= 6 {
                break;
            }
        }
    }

    let includes = includes_for(language, text);

    CodeSummary {
        language: language.to_string(),
        ext: ext.to_string(),
        lines: text.lines().count() as u64,
        truncated,
        symbols,
        includes,
    }
}

fn add_symbol(
    symbols: &mut Vec<Symbol>,
    seen: &mut HashSet<String>,
    kind: &str,
    name: &str,
) {
    if symbols.len() >= MAX_SYMBOLS {
        return;
    }
    let name = clean_name(name);
    if name.is_empty() {
        return;
    }
    let key = format!("{kind}:{}", name.to_lowercase());
    if !seen.insert(key) {
        return;
    }
    symbols.push(Symbol {
        kind: kind.to_string(),
        name,
    });
}

fn collect(
    re: &Regex,
    text: &str,
    kind: &str,
    exclude: &[&str],
    symbols: &mut Vec<Symbol>,
    seen: &mut HashSet<String>,
) {
    for cap in re.captures_iter(text) {
        if symbols.len() >= MAX_SYMBOLS {
            break;
        }
        let Some(name) = cap.get(1) else { continue };
        let name = name.as_str().trim();
        if name.is_empty() || exclude.iter().any(|word| word.eq_ignore_ascii_case(name)) {
            continue;
        }
        add_symbol(symbols, seen, kind, name);
    }
}

fn clean_name(raw: &str) -> String {
    let name = raw.trim().trim_matches(|c| c == '*' || c == '&').trim();
    if name.chars().count() > 48 {
        let shortened: String = name.chars().take(48).collect();
        format!("{shortened}…")
    } else {
        name.replace(['\n', '\r', '\t'], " ")
    }
}

fn includes_for(language: &str, text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut push = |value: &str| {
        let value = value.trim().trim_matches(['"', '\'', '<', '>']);
        if value.is_empty() || out.iter().any(|existing| existing == value) {
            return;
        }
        if out.len() < MAX_INCLUDES {
            out.push(value.to_string());
        }
    };
    match language {
        "C" | "C++" | "C/C++" | "Objective-C" => {
            for cap in c_include_re().captures_iter(text) {
                if let Some(item) = cap.get(1) {
                    push(item.as_str());
                }
            }
        }
        "Assembly" => {
            for cap in asm_include_re().captures_iter(text) {
                if let Some(item) = cap.get(1) {
                    push(item.as_str());
                }
            }
        }
        "Basic" => {
            for cap in basic_include_re().captures_iter(text) {
                if let Some(item) = cap.get(1).or_else(|| cap.get(2)) {
                    push(item.as_str());
                }
            }
        }
        "HTML" => {
            for cap in html_ref_re().captures_iter(text) {
                if let Some(item) = cap.get(1) {
                    push(item.as_str());
                }
            }
        }
        "CSS" => {
            for cap in css_import_re().captures_iter(text) {
                if let Some(item) = cap.get(1) {
                    push(item.as_str());
                }
            }
        }
        "JavaScript" | "TypeScript" => {
            for cap in js_import_re().captures_iter(text) {
                if let Some(item) = cap.get(1) {
                    push(item.as_str());
                }
            }
        }
        _ => {}
    }
    out
}

fn strip_tags(value: &str) -> String {
    let stripped = html_tag_re().replace_all(value, " ");
    stripped
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

const CONTROL_WORDS: &[&str] = &[
    "if", "for", "while", "switch", "else", "do", "return", "sizeof", "case", "catch",
    "foreach", "unless", "defined", "new", "delete",
];

const ASM_LABEL_SKIP: &[&str] = &["start", "text", "data", "bss", "code", "endp", "ends"];

const BATCH_LABEL_SKIP: &[&str] = &["eof"];

const CSS_SELECTOR_SKIP: &[&str] = &[
    "from", "to", "0%", "25%", "50%", "75%", "100%", "root", "media", "supports", "font-face",
    "keyframes", "charset", "import",
];

macro_rules! cached_re {
    ($name:ident, $pattern:expr) => {
        fn $name() -> &'static Regex {
            static CACHE: OnceLock<Regex> = OnceLock::new();
            CACHE.get_or_init(|| Regex::new($pattern).unwrap())
        }
    };
}

cached_re!(
    c_func_re,
    r"(?m)^[A-Za-z_][A-Za-z0-9_ \t\*&:<>,]*\b([A-Za-z_][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*(?:const\s*)?\{"
);
cached_re!(
    c_proto_re,
    r"(?m)^[A-Za-z_][A-Za-z0-9_ \t\*&:<>,]*\b([A-Za-z_][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*;"
);
cached_re!(c_struct_re, r"(?m)^\s*(?:typedef\s+)?(?:struct|union|enum)\s+([A-Za-z_]\w*)");
cached_re!(
    class_re,
    r"(?m)^\s*(?:template\s*<[^>\n]*>\s*)?(?:class|struct)\s+([A-Za-z_]\w*)"
);
cached_re!(
    objc_type_re,
    r"(?m)^\s*(?:@interface|@implementation|@protocol)\s+([A-Za-z_]\w*)"
);
cached_re!(
    objc_method_re,
    r"(?m)^\s*[-+]\s*\([^)]*\)\s*([A-Za-z_]\w*)"
);
cached_re!(
    asm_proc_re,
    r"(?mi)^\s*([A-Za-z_.$?@][\w.$?@]*)\s+proc\b"
);
cached_re!(
    asm_label_re,
    r"(?m)^\s*([A-Za-z_.$?@][\w.$?@]*):\s*$"
);
cached_re!(
    basic_sub_re,
    r"(?mi)^\s*(?:public\s+|private\s+|static\s+)?(?:sub|function)\s+([A-Za-z_]\w*)"
);
cached_re!(basic_label_re, r"(?m)^\s*([A-Za-z_]\w*):\s*$");
cached_re!(
    sql_object_re,
    r#"(?i)\bcreate\s+(?:or\s+replace\s+)?(table|view|index|procedure|function|trigger)\s+(?:if\s+not\s+exists\s+)?([\w.\[\]"]+)"#
);
cached_re!(
    js_class_re,
    r"(?m)^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)"
);
cached_re!(
    js_func_re,
    r"(?m)^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)"
);
cached_re!(
    js_arrow_re,
    r"(?m)^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>"
);
cached_re!(py_def_re, r"(?m)^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)");
cached_re!(py_class_re, r"(?m)^\s*class\s+([A-Za-z_]\w*)");
cached_re!(
    rust_fn_re,
    r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)"
);
cached_re!(
    rust_type_re,
    r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type)\s+([A-Za-z_]\w*)"
);
cached_re!(
    go_func_re,
    r"(?m)^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)"
);
cached_re!(go_type_re, r"(?m)^\s*type\s+([A-Za-z_]\w*)");
cached_re!(
    typed_class_re,
    r"(?m)^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|data|open|export)\s+)*(?:class|interface|enum|struct|object|record)\s+([A-Za-z_]\w*)"
);
cached_re!(php_class_re, r"(?mi)^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_]\w*)");
cached_re!(function_word_re, r"(?mi)^\s*(?:(?:public|private|protected|static|async|export)\s+)*function\s+&?\s*([A-Za-z_]\w*)");
cached_re!(
    method_re,
    r"(?m)^\s*(?:(?:public|private|protected|static|final|override|virtual|async|internal|suspend)\s+)+[\w<>\[\],.?]+\s+([A-Za-z_]\w*)\s*\("
);
cached_re!(
    ruby_type_re,
    r"(?m)^\s*(?:class|module)\s+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)"
);
cached_re!(ruby_def_re, r"(?m)^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)");
cached_re!(lua_func_re, r"(?m)^\s*(?:local\s+)?function\s+([\w.:]+)");
cached_re!(
    shell_func_re,
    r"(?m)^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)\s*\{?"
);
cached_re!(shell_kw_re, r"(?m)^\s*function\s+([A-Za-z_][\w-]*)");
cached_re!(ps_func_re, r"(?mi)^\s*function\s+([\w-]+)");
cached_re!(batch_label_re, r"(?m)^\s*:([A-Za-z_]\w*)");
cached_re!(
    pascal_re,
    r"(?mi)^\s*(?:procedure|function)\s+([A-Za-z_]\w*)"
);
cached_re!(
    fortran_re,
    r"(?mi)^\s*(?:subroutine|function|program)\s+([A-Za-z_]\w*)"
);
cached_re!(r_func_re, r"(?m)^\s*([A-Za-z.][\w.]*)\s*<-\s*function");
cached_re!(perl_sub_re, r"(?m)^\s*sub\s+([A-Za-z_]\w*)");
cached_re!(
    css_selector_re,
    r"(?m)^\s*([^\s{}@;/][^{};]*?)\s*\{"
);
cached_re!(html_title_re, r"(?is)<title[^>]*>(.*?)</title>");
cached_re!(html_heading_re, r"(?is)<h[1-2][^>]*>(.*?)</h[12]>");
cached_re!(html_tag_re, r"(?is)<[^>]*>");
cached_re!(md_heading_re, r"(?m)^#{1,4}\s+(.+?)\s*#*\s*$");

cached_re!(
    c_include_re,
    r#"(?m)^\s*#\s*(?:include|import)\s*[<"]([^">]+)[">]"#
);
cached_re!(
    asm_include_re,
    r#"(?mi)^\s*(?:include|\.include)\s+[<"']?([^"'>\s]+)"#
);
cached_re!(
    basic_include_re,
    r#"(?mi)(?:\$include\s*[:=]?\s*['"]([^'"]+)['"]|\{\$i\s+([^}\s]+))"#
);
cached_re!(
    html_ref_re,
    r#"(?is)<(?:link|script)[^>]+(?:href|src)\s*=\s*["']([^"']+)["']"#
);
cached_re!(
    css_import_re,
    r#"(?i)@import\s+(?:url\()?\s*["']([^"')]+)["']"#
);
cached_re!(
    js_import_re,
    r#"(?m)(?:import\s+[^'"]*from\s*|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]"#
);

#[cfg(test)]
mod tests {
    use super::*;

    fn names(summary: &CodeSummary, kind: &str) -> Vec<String> {
        summary
            .symbols
            .iter()
            .filter(|symbol| symbol.kind == kind)
            .map(|symbol| symbol.name.clone())
            .collect()
    }

    #[test]
    fn maps_languages() {
        assert_eq!(language("cpp"), Some("C++"));
        assert_eq!(language("bas"), Some("Basic"));
        assert_eq!(language("asm"), Some("Assembly"));
        assert_eq!(language("exe"), None);
    }

    #[test]
    fn extracts_c_functions_and_includes() {
        let text = "#include \"b.h\"\n#include <stdio.h>\n\nstatic int add(int a, int b) {\n  return a + b;\n}\n\nint main(void)\n{\n  return add(1, 2);\n}\n";
        let summary = analyze("C", "c", text, false);
        let funcs = names(&summary, "function");
        assert!(funcs.contains(&"add".to_string()));
        assert!(funcs.contains(&"main".to_string()));
        assert!(!funcs.contains(&"if".to_string()));
        assert_eq!(summary.includes, vec!["b.h", "stdio.h"]);
    }

    #[test]
    fn extracts_cpp_objects() {
        let text = "class Widget {\npublic:\n  void draw();\n};\n\nstruct Point { int x; };\n\nvoid Widget::draw() {\n}\n";
        let summary = analyze("C++", "cpp", text, false);
        let objects = names(&summary, "object");
        assert!(objects.contains(&"Widget".to_string()));
        assert!(objects.contains(&"Point".to_string()));
    }

    #[test]
    fn extracts_basic_subroutines() {
        let text = "' $INCLUDE: 'defs.bi'\nDECLARE SUB Hello ()\nSUB Hello ()\n  PRINT \"hi\"\nEND SUB\nFUNCTION Add (a, b)\n  Add = a + b\nEND FUNCTION\n";
        let summary = analyze("Basic", "bas", text, false);
        let subs = names(&summary, "subroutine");
        assert!(subs.contains(&"Hello".to_string()));
        assert!(subs.contains(&"Add".to_string()));
        assert_eq!(summary.includes, vec!["defs.bi"]);
    }

    #[test]
    fn extracts_sql_objects() {
        let text = "CREATE TABLE users (id INT);\ncreate or replace view active_users as select * from users;\nCREATE INDEX idx_users ON users(id);\n";
        let summary = analyze("SQL", "sql", text, false);
        let objects = summary
            .symbols
            .iter()
            .map(|symbol| symbol.name.clone())
            .collect::<Vec<_>>();
        assert!(objects.contains(&"users".to_string()));
        assert!(objects.contains(&"active_users".to_string()));
        assert!(objects.contains(&"idx_users".to_string()));
    }

    #[test]
    fn extracts_asm_procedures_and_labels() {
        let text = "INCLUDE macros.inc\nstart PROC\nloop1:\n  jmp loop1\nstart ENDP\nEND\n";
        let summary = analyze("Assembly", "asm", text, false);
        let procs = names(&summary, "procedure");
        let labels = names(&summary, "label");
        assert!(procs.contains(&"start".to_string()));
        assert!(labels.contains(&"loop1".to_string()));
        assert_eq!(summary.includes, vec!["macros.inc"]);
    }

    #[test]
    fn falls_back_to_text_lines() {
        let summary = analyze("Text", "txt", "\nfirst line\nsecond line\n", false);
        let lines = names(&summary, "line");
        assert_eq!(lines, vec!["first line", "second line"]);
        assert_eq!(summary.lines, 3);
    }

    #[test]
    fn caps_symbols() {
        let text = (0..40)
            .map(|index| format!("int f{index}(void) {{\n}}\n"))
            .collect::<String>();
        let summary = analyze("C", "c", &text, false);
        assert_eq!(summary.symbols.len(), MAX_SYMBOLS);
    }
}
