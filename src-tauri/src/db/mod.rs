//! The app's SQLite database: opening it, running schema migrations, and the queries the importer
//! and the screens need.
//!
//! Rules (scenario matching, ranks, suspicious runs) stay in TypeScript. This module stores raw
//! runs and the player's choices and never computes results.

mod app_data;

pub use app_data::*;

use std::{
    collections::HashMap,
    fmt,
    path::{Path, PathBuf},
    time::Duration,
};

use rusqlite::{
    Connection, OptionalExtension, ToSql, params,
    types::{FromSql, FromSqlError, FromSqlResult, ToSqlOutput, ValueRef},
};
use serde::{Deserialize, Serialize};

/// Schema migrations in order. A database's `user_version` is the number that have run on it.
const MIGRATIONS: &[&str] = &[
    include_str!("../../migrations/0001_init.sql"),
    include_str!("../../migrations/0002_day_setup.sql"),
    include_str!("../../migrations/0003_restarted_runs.sql"),
];

/// File name of the database inside the app data folder.
pub const DB_FILE_NAME: &str = "tracker.db";

#[derive(Debug)]
pub enum DbError {
    Sqlite(rusqlite::Error),
    /// Reading or writing a file next to the database (e.g. a copy before a restore).
    Io(std::io::Error),
    /// The file was written by a newer version of the app, which this version can't read safely.
    TooNew {
        found: i64,
        supported: i64,
    },
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DbError::Sqlite(err) => write!(f, "database error: {err}"),
            DbError::Io(err) => write!(f, "file error: {err}"),
            DbError::TooNew { found, supported } => write!(
                f,
                "the database was created by a newer version of the app (schema {found}, this version reads up to {supported})"
            ),
        }
    }
}

impl std::error::Error for DbError {}

impl From<rusqlite::Error> for DbError {
    fn from(err: rusqlite::Error) -> Self {
        DbError::Sqlite(err)
    }
}

impl From<std::io::Error> for DbError {
    fn from(err: std::io::Error) -> Self {
        DbError::Io(err)
    }
}

pub type Result<T> = std::result::Result<T, DbError>;

/// An enum stored as one of a fixed set of TEXT values (the CHECK constraints in the schema).
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        pub enum $name {
            $(#[serde(rename = $text)] $variant),+
        }

        impl $name {
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }
        }

        impl ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                Ok(self.as_str().into())
            }
        }

        impl FromSql for $name {
            fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
                match value.as_str()? {
                    $($text => Ok(Self::$variant),)+
                    other => Err(FromSqlError::Other(
                        format!("unknown {} value '{other}'", stringify!($name)).into(),
                    )),
                }
            }
        }
    };
}

text_enum!(
    /// Where a run came from.
    RunSource { File => "file", Manual => "manual", Legacy => "legacy" }
);

text_enum!(
    /// The player's decision about a run, as `RecordExclusion.status` in TypeScript.
    OverrideStatus { Excluded => "excluded", Suspicious => "suspicious", Kept => "kept" }
);

text_enum!(
    /// Why a run has an override, as `RecordExclusion.reason` in TypeScript.
    OverrideReason { ZeroScore => "zero-score", LowVsMedian => "low-vs-median", Manual => "manual" }
);

/// A run to store. `identity` is the dedupe key and must match `recordKey()` in TypeScript.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewRun {
    pub identity: String,
    pub source: RunSource,
    /// Scenario name as written in the stats file; matching happens in TypeScript.
    pub scenario: String,
    pub score: f64,
    /// UTC milliseconds.
    pub played_at: i64,
    /// Local time from the file name, e.g. `2026-11-03T19:31:02`.
    pub played_local: String,
    pub source_file: Option<String>,
    /// The player restarted the run before its end, as its stats file says.
    pub restarted: bool,
    pub sensitivity: Option<f64>,
    pub fov: Option<f64>,
    pub dpi: Option<f64>,
    pub note: Option<String>,
}

/// What an import changed in the stored runs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ImportedRuns {
    /// Runs that weren't stored before.
    pub added: usize,
    /// Stored runs whose `restarted` mark was different.
    pub updated: usize,
}

text_enum!(
    /// What happened when a stats file was read.
    FileStatus { Imported => "imported", Failed => "failed", Skipped => "skipped" }
);

/// A stats file after the importer read it.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedFile {
    pub path: String,
    pub size: i64,
    /// UTC milliseconds.
    pub mtime: i64,
    pub status: FileStatus,
    /// Why it gave no run (a `ParseFailure` code or a read error).
    pub error: Option<String>,
}

/// What the database remembers about a stats file, to tell whether it changed since.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FileState {
    pub size: Option<i64>,
    pub mtime: Option<i64>,
    pub status: FileStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunOverride {
    /// Identity of the run it applies to. The run doesn't have to be imported yet.
    pub identity: String,
    pub status: OverrideStatus,
    pub reason: OverrideReason,
    pub note: Option<String>,
    /// UTC milliseconds.
    pub updated_at: i64,
}

pub struct Db {
    conn: Connection,
    /// The database file; None in memory.
    path: Option<PathBuf>,
}

impl Db {
    /// Opens (or creates) the database file and brings its schema up to date.
    pub fn open(path: &Path) -> Result<Db> {
        let conn = Connection::open(path)?;
        // WAL lets the screens read while the importer writes.
        conn.pragma_update_and_check(None, "journal_mode", "wal", |row| row.get::<_, String>(0))?;
        conn.pragma_update(None, "synchronous", "normal")?;
        Self::prepare(conn, Some(path.to_path_buf()))
    }

    /// A throwaway database.
    #[cfg(test)]
    pub fn open_in_memory() -> Result<Db> {
        Self::prepare(Connection::open_in_memory()?, None)
    }

    fn prepare(mut conn: Connection, path: Option<PathBuf>) -> Result<Db> {
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        migrate(&mut conn)?;
        Ok(Db { conn, path })
    }

    pub fn schema_version(&self) -> Result<i64> {
        Ok(self
            .conn
            .pragma_query_value(None, "user_version", |row| row.get(0))?)
    }

    /// Stores runs in one transaction, skipping any whose identity is already stored.
    /// Returns how many were new.
    pub fn insert_runs(&mut self, runs: &[NewRun], now: i64) -> Result<usize> {
        Ok(self.record_import(runs, &[], now)?.added)
    }

    /// Stores the runs read from a batch of stats files and what happened to each file, in one
    /// transaction. A run already stored only takes the file's `restarted` mark.
    pub fn record_import(
        &mut self,
        runs: &[NewRun],
        files: &[ImportedFile],
        now: i64,
    ) -> Result<ImportedRuns> {
        let tx = self.conn.transaction()?;
        let mut changed = ImportedRuns::default();
        {
            let mut insert = tx.prepare_cached(
                "INSERT OR IGNORE INTO runs (identity, source, scenario_raw, score, played_at, played_local,
                   source_file, restarted, sensitivity, fov, dpi, note, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            )?;
            let mut update = tx.prepare_cached(
                "UPDATE runs SET restarted = ?2
                 WHERE identity = ?1 AND restarted <> ?2 AND source <> 'manual'",
            )?;
            for run in runs {
                let added = insert.execute(params![
                    run.identity,
                    run.source,
                    run.scenario,
                    run.score,
                    run.played_at,
                    run.played_local,
                    run.source_file,
                    run.restarted,
                    run.sensitivity,
                    run.fov,
                    run.dpi,
                    run.note,
                    now,
                ])?;
                changed.added += added;
                if added == 0 {
                    changed.updated += update.execute(params![run.identity, run.restarted])?;
                }
            }
            let mut file_row = tx.prepare_cached(
                "INSERT INTO import_files (path, size, mtime, status, error, imported_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (path) DO UPDATE SET
                   size = excluded.size, mtime = excluded.mtime, status = excluded.status,
                   error = excluded.error, imported_at = excluded.imported_at",
            )?;
            for file in files {
                file_row.execute(params![
                    file.path,
                    file.size,
                    file.mtime,
                    file.status,
                    file.error,
                    now
                ])?;
            }
        }
        tx.commit()?;
        Ok(changed)
    }

    /// Size, modified time and outcome of every stats file read so far, by path.
    pub fn import_file_states(&self) -> Result<HashMap<String, FileState>> {
        let mut query = self
            .conn
            .prepare_cached("SELECT path, size, mtime, status FROM import_files")?;
        let rows = query.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                FileState {
                    size: row.get(1)?,
                    mtime: row.get(2)?,
                    status: row.get(3)?,
                },
            ))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Stats files that gave no run, with the reason, by path.
    pub fn failed_files(&self) -> Result<Vec<(String, String)>> {
        let mut query = self.conn.prepare_cached(
            "SELECT path, COALESCE(error, '') FROM import_files WHERE status = 'failed' ORDER BY path",
        )?;
        let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Number of stored runs, not counting deleted manual runs.
    #[cfg(test)]
    pub fn run_count(&self) -> Result<i64> {
        Ok(self.conn.query_row(
            "SELECT COUNT(*) FROM runs WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?)
    }

    /// Adds or replaces the player's decision about a run.
    pub fn set_override(&self, item: &RunOverride) -> Result<()> {
        self.conn.execute(
            "INSERT INTO run_overrides (identity, status, reason, note, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (identity) DO UPDATE SET
               status = excluded.status, reason = excluded.reason,
               note = excluded.note, updated_at = excluded.updated_at",
            params![
                item.identity,
                item.status,
                item.reason,
                item.note,
                item.updated_at
            ],
        )?;
        Ok(())
    }

    pub fn clear_override(&self, identity: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM run_overrides WHERE identity = ?1", [identity])?;
        Ok(())
    }

    pub fn overrides(&self) -> Result<Vec<RunOverride>> {
        let mut query = self.conn.prepare_cached(
            "SELECT identity, status, reason, note, updated_at FROM run_overrides ORDER BY identity",
        )?;
        let rows = query.query_map([], |row| {
            Ok(RunOverride {
                identity: row.get(0)?,
                status: row.get(1)?,
                reason: row.get(2)?,
                note: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// A settings value as stored (JSON text), if set.
    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, json: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [key, json],
        )?;
        Ok(())
    }
}

/// Runs every migration the database hasn't had yet, each in its own transaction.
fn migrate(conn: &mut Connection) -> Result<()> {
    let supported = MIGRATIONS.len() as i64;
    let found: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if found > supported {
        return Err(DbError::TooNew { found, supported });
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(found as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", index as i64 + 1)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::importer::{
        parser::parse_kovaak_csv,
        pipeline::{ScanOptions, import_folder},
    };
    use std::{path::PathBuf, sync::Mutex, time::UNIX_EPOCH};

    const TABLES: &[&str] = &[
        "benchmark_difficulties",
        "days",
        "import_files",
        "plans",
        "ranks",
        "run_overrides",
        "runs",
        "scenario_aliases",
        "scenarios",
        "settings",
        "setups",
        "thresholds",
        "tracked_benchmarks",
    ];

    fn temp_db(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("kovaak-db-test-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join(DB_FILE_NAME)
    }

    fn file_run(file: &str, score: f64) -> NewRun {
        NewRun {
            identity: format!("csv:{file}:2026-11-03T10:31:02.000Z:{score}"),
            source: RunSource::File,
            scenario: "VT Pasu Intermediate S5".into(),
            score,
            played_at: 1_793_701_862_000,
            played_local: "2026-11-03T19:31:02".into(),
            source_file: Some(file.into()),
            restarted: false,
            sensitivity: Some(0.35),
            fov: Some(103.0),
            dpi: None,
            note: None,
        }
    }

    fn table_names(db: &Db) -> Vec<String> {
        let mut query = db
            .conn
            .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
            .unwrap();
        query
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn a_new_database_gets_every_table() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(db.schema_version().unwrap(), MIGRATIONS.len() as i64);
        assert_eq!(table_names(&db), TABLES);
    }

    #[test]
    fn reopening_a_file_keeps_its_data_and_runs_no_migration_twice() {
        let path = temp_db("reopen");
        {
            let mut db = Db::open(&path).unwrap();
            let mode: String = db
                .conn
                .pragma_query_value(None, "journal_mode", |row| row.get(0))
                .unwrap();
            assert_eq!(mode, "wal");
            db.insert_runs(&[file_run("a.csv", 712.0)], 1).unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), MIGRATIONS.len() as i64);
        assert_eq!(db.run_count().unwrap(), 1);
    }

    #[test]
    fn the_same_run_is_stored_once() {
        let mut db = Db::open_in_memory().unwrap();
        let run = file_run("a.csv", 712.0);
        assert_eq!(db.insert_runs(std::slice::from_ref(&run), 1).unwrap(), 1);
        assert_eq!(
            db.insert_runs(std::slice::from_ref(&run), 2).unwrap(),
            0,
            "a second import adds nothing"
        );
        assert_eq!(
            db.insert_runs(
                &[run, file_run("b.csv", 650.0), file_run("b.csv", 650.0)],
                3
            )
            .unwrap(),
            1,
            "duplicates inside one batch count once"
        );
        assert_eq!(db.run_count().unwrap(), 2);
    }

    #[test]
    fn importing_a_stored_run_again_changes_only_its_restart_mark() {
        let mut db = Db::open_in_memory().unwrap();
        let legacy = NewRun {
            source: RunSource::Legacy,
            ..file_run("a.csv", 12.0)
        };
        let manual = NewRun {
            source: RunSource::Manual,
            identity: "manual-1".into(),
            ..file_run("b.csv", 13.0)
        };
        db.insert_runs(&[legacy.clone(), manual.clone()], 1)
            .unwrap();
        let before = db.runs_after(0).unwrap();

        let reread = [&legacy, &manual].map(|run| NewRun {
            source: RunSource::File,
            scenario: "Renamed".into(),
            restarted: true,
            ..run.clone()
        });
        let changed = |added, updated| ImportedRuns { added, updated };
        assert_eq!(db.record_import(&reread, &[], 2).unwrap(), changed(0, 1));
        let mut expected = before;
        expected[0].restarted = true;
        assert_eq!(db.runs_after(0).unwrap(), expected);
        assert_eq!(db.record_import(&reread, &[], 3).unwrap(), changed(0, 0));

        assert_eq!(db.record_import(&[legacy], &[], 4).unwrap(), changed(0, 1));
        assert!(
            !db.runs_after(0).unwrap()[0].restarted,
            "the file decides, both ways"
        );
    }

    #[test]
    fn overrides_are_kept_by_identity_even_before_the_run_is_imported() {
        let mut db = Db::open_in_memory().unwrap();
        let run = file_run("a.csv", 12.0);
        let mut item = RunOverride {
            identity: run.identity.clone(),
            status: OverrideStatus::Excluded,
            reason: OverrideReason::Manual,
            note: Some("mouse died".into()),
            updated_at: 10,
        };
        db.set_override(&item).unwrap();
        db.insert_runs(&[run], 11).unwrap();
        assert_eq!(db.overrides().unwrap(), vec![item.clone()]);

        item.status = OverrideStatus::Kept;
        item.note = None;
        item.updated_at = 12;
        db.set_override(&item).unwrap();
        assert_eq!(
            db.overrides().unwrap(),
            vec![item.clone()],
            "setting again replaces"
        );

        db.clear_override(&item.identity).unwrap();
        assert!(db.overrides().unwrap().is_empty());
    }

    #[test]
    fn settings_round_trip_as_json_text() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(db.setting("rules.dayStartHour").unwrap(), None);
        db.set_setting("rules.dayStartHour", "4").unwrap();
        db.set_setting("rules.dayStartHour", "5").unwrap();
        assert_eq!(
            db.setting("rules.dayStartHour").unwrap().as_deref(),
            Some("5")
        );
    }

    #[test]
    fn values_outside_the_schema_are_refused() {
        let db = Db::open_in_memory().unwrap();
        let bad_source = db.conn.execute(
            "INSERT INTO runs (identity, source, scenario_raw, score, played_at, played_local, created_at)
             VALUES ('x', 'web', 's', 1, 1, '2026-11-03T19:31:02', 1)",
            [],
        );
        assert!(bad_source.is_err());
        db.conn
            .execute(
                "INSERT INTO tracked_benchmarks (benchmark, difficulty, sort_order, active) VALUES ('Viscose', 'Easier', 0, 1)",
                [],
            )
            .unwrap();
        let second_active = db.conn.execute(
            "INSERT INTO tracked_benchmarks (benchmark, difficulty, sort_order, active) VALUES ('Viscose', 'Medium', 1, 1)",
            [],
        );
        assert!(second_active.is_err(), "only one benchmark is active");
    }

    #[test]
    fn a_version_1_database_keeps_its_days_and_gains_their_setup() {
        let path = temp_db("version-1");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute(
                "INSERT INTO days (day_key, mood, note, updated_at) VALUES
                   ('2026-11-02', '{\"sleep\":\"好\"}', '', 1), ('2026-11-03', '{}', '手腕有点紧', 2)",
                [],
            )
            .unwrap();
        }
        let day = |key: &str, mood, note: &str| DayEntry {
            day_key: key.into(),
            mood,
            note: note.into(),
            setup: Default::default(),
        };
        let mut days = vec![
            day("2026-11-02", serde_json::json!({ "sleep": "好" }), ""),
            day("2026-11-03", serde_json::json!({}), "手腕有点紧"),
        ];
        let db = Db::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), MIGRATIONS.len() as i64);
        assert_eq!(db.load_app_data().unwrap().days, days);

        days[1].setup.insert("dpi".into(), "800".into());
        db.save_day(&days[1], 3).unwrap();
        drop(db);
        let reopened = Db::open(&path).unwrap();
        assert_eq!(reopened.load_app_data().unwrap().days, days);
    }

    /// A database whose stats files were all imported before runs had a restart mark.
    #[test]
    fn upgrading_reads_every_imported_file_once_more_for_its_restart_mark() {
        let path = temp_db("version-2");
        let stats = path.with_file_name("stats");
        std::fs::create_dir_all(&stats).unwrap();
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(MIGRATIONS[0]).unwrap();
        conn.execute_batch(MIGRATIONS[1]).unwrap();
        conn.pragma_update(None, "user_version", 2).unwrap();
        // Saved at, attempt began at, score.
        for (saved, start, score) in [
            ("19.31.02", "19:30:02.100", 712.0),
            ("19.32.10", "19:32:10.700", 31.0),
            ("19.33.00", "19:33:00.300", 640.0),
            ("19.34.00", "19:34:00.900", 25.0),
        ] {
            let name = format!("Pasu - Challenge - 2026.11.03-{saved} Stats.csv");
            let text = format!(
                "Kill #,Timestamp\n\nScore:,{score}\nScenario:,Pasu\nChallenge Start:,{start}\n"
            );
            let file = stats.join(&name);
            std::fs::write(&file, &text).unwrap();
            let meta = std::fs::metadata(&file).unwrap();
            let mtime = meta.modified().unwrap().duration_since(UNIX_EPOCH).unwrap();
            let run = parse_kovaak_csv(&text, &name, None).unwrap();
            conn.execute(
                "INSERT INTO runs (identity, source, scenario_raw, score, played_at, played_local, source_file, created_at)
                 VALUES (?1, 'file', ?2, ?3, ?4, ?5, ?6, 1)",
                params![run.identity, run.scenario, run.score, run.played_at, run.played_local, name],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO import_files (path, size, mtime, status, imported_at) VALUES (?1, ?2, ?3, 'imported', 1)",
                params![file.to_string_lossy(), meta.len() as i64, mtime.as_millis() as i64],
            )
            .unwrap();
        }
        // The player kept the third run, ignored the fourth and typed one in.
        conn.execute_batch(
            "INSERT INTO run_overrides (identity, status, reason, note, updated_at)
               SELECT identity, 'kept', 'manual', NULL, 5 FROM runs WHERE id = 3;
             INSERT INTO run_overrides (identity, status, reason, note, updated_at)
               SELECT identity, 'excluded', 'manual', 'mouse died', 6 FROM runs WHERE id = 4;
             INSERT INTO runs (identity, source, scenario_raw, score, played_at, played_local, note, created_at)
               VALUES ('manual-1', 'manual', 'Pasu', 650, 1793701862000, '2026-11-03T19:31:02', 'warm-up', 1);
             INSERT INTO days (day_key, note, updated_at) VALUES ('2026-11-03', '手腕有点紧', 2);",
        )
        .unwrap();
        drop(conn);

        let db = Db::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), MIGRATIONS.len() as i64);
        let before = db.load_app_data().unwrap();
        let marks = |data: &AppData| {
            data.runs
                .iter()
                .map(|run| run.restarted)
                .collect::<Vec<_>>()
        };
        assert_eq!(marks(&before), [false; 5]);
        drop(db);

        // The import at the next start, even if the app was closed before it ran.
        let db = Mutex::new(Db::open(&path).unwrap());
        let import = || import_folder(&db, &stats, ScanOptions::default(), 9, |_, _| {}).unwrap();
        let first = import();
        assert_eq!((first.read, first.added, first.updated), (4, 0, 3));
        let after = db.lock().unwrap().load_app_data().unwrap();
        assert_eq!(marks(&after), [false, true, true, true, false]);
        let mut expected = before;
        for (run, now) in expected.runs.iter_mut().zip(&after.runs) {
            run.restarted = now.restarted;
        }
        expected.last_import_at = Some(9);
        assert_eq!(after, expected, "nothing but the marks changed");
        assert_eq!(after.overrides.len(), 2);

        let again = import();
        assert_eq!((again.read, again.updated), (0, 0), "only once");
    }

    #[test]
    fn a_database_from_a_newer_app_is_refused() {
        let path = temp_db("too-new");
        {
            let conn = Connection::open(&path).unwrap();
            conn.pragma_update(None, "user_version", 99).unwrap();
        }
        match Db::open(&path) {
            Err(DbError::TooNew { found: 99, .. }) => {}
            Err(other) => panic!("expected TooNew, got {other}"),
            Ok(_) => panic!("expected TooNew, got an open database"),
        }
    }
}
