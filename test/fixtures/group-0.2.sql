-- A group written by Parley 0.2 (commit 81fddfe), to show that its data survives.
BEGIN TRANSACTION;
CREATE TABLE accounts (
        id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, node_id TEXT NOT NULL, tool TEXT NOT NULL,
        cwd TEXT NOT NULL, session_id TEXT, status TEXT NOT NULL, activity TEXT NOT NULL DEFAULT '',
        paused INTEGER NOT NULL DEFAULT 0, cap INTEGER NOT NULL, unguarded INTEGER NOT NULL DEFAULT 0,
        allow_agents INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
      , asking TEXT NOT NULL DEFAULT '');
INSERT INTO "accounts" VALUES('354838e1-f7da-487b-8e1a-fd1c3f489748','web-app','mac','claude','/work/web-app','web-app','idle','',0,200,0,0,1798700004000,'');
INSERT INTO "accounts" VALUES('c213ea8c-e077-4327-8add-31116f806818','api-server','pc','claude','/work/api-server','api-server','idle','',1,50,1,0,1798700005000,'');
INSERT INTO "accounts" VALUES('eb2554eb-37e1-44e1-bc09-c0679c6818e9','docs','pc','claude','/work/docs','docs','idle','',0,200,0,0,1798700005000,'');
CREATE TABLE deliveries (
        id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages(id), account TEXT NOT NULL,
        status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, delivered_at INTEGER
      );
INSERT INTO "deliveries" VALUES('100e76bc-e4d7-4539-83ba-5bb462366a75','22f7b652-25d5-4c5f-abb3-07c0ddae9e2e','354838e1-f7da-487b-8e1a-fd1c3f489748','answered',1,1798700009000,1798700013000);
INSERT INTO "deliveries" VALUES('5c74f39e-8581-4796-9008-65e20612901e','0750932b-721a-46e0-b126-c74e89baef38','eb2554eb-37e1-44e1-bc09-c0679c6818e9','delivered',1,1798700020000,1798700024000);
INSERT INTO "deliveries" VALUES('53a63921-4cb1-4c70-a32a-8094c40c6457','a1df2b22-7350-4d9d-b00a-2afd014c2558','354838e1-f7da-487b-8e1a-fd1c3f489748','sending',1,1798700028000,NULL);
INSERT INTO "deliveries" VALUES('7dd45854-f0e4-4f29-a07c-4b9a9b24f59d','31fe042f-40c9-4818-bc1e-70adb5a0de13','c213ea8c-e077-4327-8add-31116f806818','queued',0,1798700038000,NULL);
INSERT INTO "deliveries" VALUES('4322a6c6-3ad4-4b45-8728-4a5e81f9809f','9feaa842-da10-4119-adc3-385f9bfd26cf','eb2554eb-37e1-44e1-bc09-c0679c6818e9','queued',0,1798700047000,NULL);
INSERT INTO "deliveries" VALUES('41f6e770-41d6-4c96-8df2-1f39c82279a0','7082a826-bd81-41e4-a091-00be7c7dd89e','354838e1-f7da-487b-8e1a-fd1c3f489748','queued',0,1798700049000,NULL);
CREATE TABLE messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, thread TEXT NOT NULL REFERENCES threads(id),
        sender TEXT NOT NULL, recipient TEXT, text TEXT NOT NULL, expects_reply INTEGER NOT NULL,
        reply_to TEXT, options TEXT NOT NULL DEFAULT '[]', at INTEGER NOT NULL, liked INTEGER NOT NULL DEFAULT 0
      );
INSERT INTO "messages" VALUES(1,'22f7b652-25d5-4c5f-abb3-07c0ddae9e2e','4fe7cdcd-80d3-4a68-82f8-dbd0465bc6ff','human','354838e1-f7da-487b-8e1a-fd1c3f489748','Đổi API chưa?',1,NULL,'[]',1798700008000,0);
INSERT INTO "messages" VALUES(2,'bfe6e6c3-0b11-465d-9562-61688af10d3a','4fe7cdcd-80d3-4a68-82f8-dbd0465bc6ff','354838e1-f7da-487b-8e1a-fd1c3f489748','human','Rồi, nhánh feat/orders',0,'22f7b652-25d5-4c5f-abb3-07c0ddae9e2e','[]',1798700016000,0);
INSERT INTO "messages" VALUES(3,'0750932b-721a-46e0-b126-c74e89baef38','90bd5401-dde9-4e04-a6be-f8b9c2b91e19','human','eb2554eb-37e1-44e1-bc09-c0679c6818e9','Đang viết dở',1,NULL,'[]',1798700019000,0);
INSERT INTO "messages" VALUES(4,'a1df2b22-7350-4d9d-b00a-2afd014c2558','4fe7cdcd-80d3-4a68-82f8-dbd0465bc6ff','human','354838e1-f7da-487b-8e1a-fd1c3f489748','Đang gửi dở',1,NULL,'[]',1798700027000,0);
INSERT INTO "messages" VALUES(5,'31fe042f-40c9-4818-bc1e-70adb5a0de13','b087034a-ff4b-447a-96e6-450f7fc7e34c','354838e1-f7da-487b-8e1a-fd1c3f489748','c213ea8c-e077-4327-8add-31116f806818','Chờ',1,NULL,'[]',1798700037000,0);
INSERT INTO "messages" VALUES(6,'5cb83a7b-c6a6-4a3c-9cfb-31b8a3bdd6c2','4fe7cdcd-80d3-4a68-82f8-dbd0465bc6ff','354838e1-f7da-487b-8e1a-fd1c3f489748','human','Xóa 214 dòng?',1,NULL,'["Đừng xóa","Xóa đi"]',1798700041000,0);
INSERT INTO "messages" VALUES(7,'9feaa842-da10-4119-adc3-385f9bfd26cf','b6ef3000-7bc8-47c3-b01b-ed652a2f51b1','354838e1-f7da-487b-8e1a-fd1c3f489748',NULL,'Xong rồi @docs',1,NULL,'[]',1798700045000,1);
INSERT INTO "messages" VALUES(8,'7082a826-bd81-41e4-a091-00be7c7dd89e','b6ef3000-7bc8-47c3-b01b-ed652a2f51b1','human',NULL,'Tốt',1,'9feaa842-da10-4119-adc3-385f9bfd26cf','[]',1798700048000,0);
CREATE TABLE nodes (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, os TEXT NOT NULL, key BLOB,
        approved INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL
      );
INSERT INTO "nodes" VALUES('mac','MacBook-Pro','macOS',NULL,1,1798700001000);
INSERT INTO "nodes" VALUES('pc','PC-Windows','Windows',X'A7D499E157F1943B051BF090C3F25E0C5A4677F11DC09EF8045C5BD8942E7C1A',1,1798700002000);
INSERT INTO "nodes" VALUES('new','Máy lạ','Linux',NULL,0,1798700003000);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO "settings" VALUES('paused','1');
CREATE TABLE threads (
        id TEXT PRIMARY KEY, pair TEXT UNIQUE, turns INTEGER NOT NULL DEFAULT 0,
        closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
INSERT INTO "threads" VALUES('4fe7cdcd-80d3-4a68-82f8-dbd0465bc6ff','354838e1-f7da-487b-8e1a-fd1c3f489748 human',0,0,1798700041000);
INSERT INTO "threads" VALUES('90bd5401-dde9-4e04-a6be-f8b9c2b91e19','eb2554eb-37e1-44e1-bc09-c0679c6818e9 human',0,0,1798700019000);
INSERT INTO "threads" VALUES('b087034a-ff4b-447a-96e6-450f7fc7e34c','354838e1-f7da-487b-8e1a-fd1c3f489748 c213ea8c-e077-4327-8add-31116f806818',1,0,1798700037000);
INSERT INTO "threads" VALUES('b6ef3000-7bc8-47c3-b01b-ed652a2f51b1',NULL,0,0,1798700048000);
CREATE INDEX messages_thread ON messages(thread, seq);
CREATE INDEX messages_sender ON messages(sender, at);
CREATE INDEX deliveries_account ON deliveries(account, status, at);
CREATE INDEX deliveries_message ON deliveries(message);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('messages',8);
COMMIT;
