"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");
const { closeHttpServer } = require("./phase9g4_teardown");

test("guarded HTTP teardown closes owned keep-alive connections within its bound", async () => {
    const server = http.createServer((_request, response) => response.end("ok"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}`);
    assert.equal(await response.text(), "ok");
    assert.equal(await closeHttpServer(server, 1000), true);
    assert.equal(server.listening, false);
});
