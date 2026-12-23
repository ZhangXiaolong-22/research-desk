BEGIN;
CREATE TABLE project(id TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)));
CREATE TABLE fields(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL);
CREATE TABLE papers(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,
 doi TEXT GENERATED ALWAYS AS (json_extract(body,'$.doi')),
 topic TEXT GENERATED ALWAYS AS (json_extract(body,'$.topic')),
 status TEXT GENERATED ALWAYS AS (json_extract(body,'$.status')));
CREATE INDEX papers_doi ON papers(project,doi);
CREATE INDEX papers_topic ON papers(project,topic,status);
CREATE TABLE origins(source TEXT PRIMARY KEY,paper TEXT NOT NULL REFERENCES papers);
CREATE TABLE categories(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,parent TEXT REFERENCES categories,path TEXT NOT NULL UNIQUE);
CREATE TABLE membership(paper TEXT REFERENCES papers,category TEXT REFERENCES categories,PRIMARY KEY(paper,category));
CREATE TABLE plans(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,source TEXT REFERENCES experiments);
CREATE TABLE experiments(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,
 no INTEGER NOT NULL,plan TEXT REFERENCES plans,day TEXT NOT NULL,UNIQUE(project,no),UNIQUE(plan));
CREATE INDEX experiment_date ON experiments(project,day);
CREATE TABLE evidence(experiment TEXT REFERENCES experiments,paper TEXT REFERENCES papers,PRIMARY KEY(experiment,paper));
CREATE TABLE files(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,paper TEXT REFERENCES papers,experiment TEXT REFERENCES experiments);
CREATE TABLE marks(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,file TEXT NOT NULL REFERENCES files);
CREATE TABLE documents(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL);
CREATE TABLE chapters(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL,document TEXT NOT NULL REFERENCES documents);
CREATE TABLE revisions(chapter TEXT REFERENCES chapters,version INTEGER,body TEXT NOT NULL,PRIMARY KEY(chapter,version));
CREATE TABLE citations(chapter TEXT REFERENCES chapters,pos INTEGER,paper TEXT REFERENCES papers,experiment TEXT REFERENCES experiments,mark TEXT REFERENCES marks,file TEXT REFERENCES files,body TEXT NOT NULL,PRIMARY KEY(chapter,pos));
CREATE TABLE schemes(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL);
CREATE TABLE imports(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES project,body TEXT NOT NULL);
PRAGMA user_version=1;
COMMIT;
