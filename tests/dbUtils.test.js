const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");
const path = require("node:path");

const dbUtilsPath = path.resolve(__dirname, "../src/dbUtils.js");

function loadDbUtilsWithMockTedious(mockTedious) {
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "tedious") {
            return mockTedious;
        }
        return originalLoad.call(this, request, parent, isMain);
    };

    delete require.cache[dbUtilsPath];
    const dbUtils = require(dbUtilsPath);
    Module._load = originalLoad;
    return dbUtils;
}

function createMockTedious() {
    const connections = [];
    class MockConnection extends EventEmitter {
        constructor(config) {
            super();
            this.config = config;
            this.closed = false;
            this.executedRequest = null;
            connections.push(this);
        }

        execSql(request) {
            this.executedRequest = request;
        }

        connect() {
            this.connectCalled = true;
        }

        close() {
            this.closed = true;
        }
    }

    class MockRequest extends EventEmitter {
        constructor(sql, callback) {
            super();
            this.sql = sql;
            this.parameters = [];
            this._callback = callback;
        }

        addParameter(name, type, value) {
            this.parameters.push({ name, type, value });
        }

        complete(err, rowCount) {
            this._callback(err, rowCount);
        }
    }

    return {
        tedious: {
            Connection: MockConnection,
            Request: MockRequest,
            TYPES: { VarChar: "VarChar", Int: "Int" }
        },
        connections
    };
}

test("executeSql executes request and routes row and completion callbacks", () => {
    const { tedious, connections } = createMockTedious();
    const dbUtils = loadDbUtilsWithMockTedious(tedious);
    const rows = [];
    let requestRowCount = null;
    let requestError = null;
    const config = {
        username: "user",
        password: "pass",
        server: "server",
        database: "db"
    };
    const command = {
        sql: "SELECT 1",
        parms: [{ name: "id", type: tedious.TYPES.Int, value: 42 }]
    };

    dbUtils.executeSql(
        config,
        command,
        row => rows.push(row),
        rowCount => { requestRowCount = rowCount; },
        err => { requestError = err; }
    );

    assert.equal(connections.length, 1);
    const connection = connections[0];
    assert.deepEqual(connection.config, {
        server: "server",
        authentication: {
            type: "default",
            options: {
                userName: "user",
                password: "pass"
            }
        },
        options: {
            database: "db",
            connectTimeout: 30000,
            requestTimeout: 30000
        }
    });

    assert.equal(connection.connectCalled, true);

    connection.emit("connect", null);

    assert.equal(connection.executedRequest.sql, "SELECT 1");
    assert.deepEqual(connection.executedRequest.parameters, [
        { name: "id", type: "Int", value: 42 }
    ]);

    connection.executedRequest.emit("row", ["row1"]);
    assert.deepEqual(rows, [["row1"]]);

    connection.executedRequest.complete(null, 2);
    assert.equal(requestRowCount, 2);
    assert.equal(requestError, null);
    assert.equal(connection.closed, true);
});

test("executeSql forwards formatted connection errors", () => {
    const { tedious, connections } = createMockTedious();
    const dbUtils = loadDbUtilsWithMockTedious(tedious);
    let requestError = null;

    dbUtils.executeSql(
        { username: "user", password: "pass", server: "server", database: "db" },
        { sql: "SELECT 1" },
        () => { },
        () => { },
        err => { requestError = err; }
    );

    connections[0].emit("connect", { name: "ConnectionError", message: "Failed", code: "EFAIL" });
    assert.equal(requestError, "ConnectionError: Failed\r\n[EFAIL]");
    assert.equal(connections[0].closed, true);
});

test("executeSql closes connection and forwards request errors", () => {
    const { tedious, connections } = createMockTedious();
    const dbUtils = loadDbUtilsWithMockTedious(tedious);
    const queryError = new Error("Query failed");
    let requestError = null;

    dbUtils.executeSql(
        { username: "user", password: "pass", server: "server", database: "db" },
        { sql: "SELECT 1" },
        () => { },
        () => { },
        err => { requestError = err; }
    );

    const connection = connections[0];
    connection.emit("connect", null);
    connection.executedRequest.complete(queryError, 0);

    assert.equal(requestError, queryError);
    assert.equal(connection.closed, true);
});

test("executeSqlFmtOnly wraps SQL and emits column metadata callback", () => {
    const { tedious, connections } = createMockTedious();
    const dbUtils = loadDbUtilsWithMockTedious(tedious);
    const metadata = [];
    let requestRowCount = null;
    let requestError = null;

    dbUtils.executeSqlFmtOnly(
        { username: "user", password: "pass", server: "server", database: "db" },
        { sql: "SELECT * FROM dbo.Users" },
        columns => metadata.push(columns),
        rowCount => { requestRowCount = rowCount; },
        err => { requestError = err; }
    );

    const connection = connections[0];
    connection.emit("connect", null);

    assert.equal(
        connection.executedRequest.sql,
        "SET FMTONLY ON; SELECT * FROM dbo.Users; SET FMTONLY OFF;"
    );

    connection.executedRequest.emit("columnMetadata", [{ colName: "id" }]);
    connection.executedRequest.complete(null, 1);

    assert.deepEqual(metadata, [[{ colName: "id" }]]);
    assert.equal(requestRowCount, 1);
    assert.equal(requestError, null);
    assert.equal(connection.closed, true);
    assert.equal(connection.connectCalled, true);
});

test("executeSql merges caller-provided connection options", () => {
    const { tedious, connections } = createMockTedious();
    const dbUtils = loadDbUtilsWithMockTedious(tedious);

    dbUtils.executeSql(
        {
            username: "user",
            password: "pass",
            server: "server",
            database: "db",
            options: { encrypt: true, trustServerCertificate: true }
        },
        { sql: "SELECT 1" },
        () => { },
        () => { },
        () => { }
    );

    assert.deepEqual(connections[0].config.options, {
        database: "db",
        connectTimeout: 30000,
        requestTimeout: 30000,
        encrypt: true,
        trustServerCertificate: true
    });
});
