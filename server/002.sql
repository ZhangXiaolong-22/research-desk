BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS translations(
  file TEXT NOT NULL REFERENCES files(id),
  page INTEGER NOT NULL CHECK(page > 0),
  model TEXT NOT NULL,
  digest TEXT NOT NULL,
  sourceHash TEXT NOT NULL,
  translation TEXT NOT NULL,
  updated TEXT NOT NULL,
  PRIMARY KEY(file,page,model,digest,sourceHash)
);
PRAGMA user_version=2;
COMMIT;
