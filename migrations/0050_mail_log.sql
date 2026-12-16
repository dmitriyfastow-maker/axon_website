-- 17.12: every letter to hello@ leaves a trace (who, what, what we did with it), so no answer can vanish silently.
CREATE TABLE IF NOT EXISTS mail_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), sender TEXT, subject TEXT, result TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS mail_log_at ON mail_log (at);
