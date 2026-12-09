"use strict";

async function boundedTeardown(label, close, fallback, timeoutMs = 15000) {
    let timer;
    let timedOut = false;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`${label} exceeded ${timeoutMs}ms during guarded teardown`));
        }, timeoutMs);
    });
    try {
        await Promise.race([Promise.resolve().then(close), timeout]);
        console.log(`Guarded teardown closed ${label}.`);
        return true;
    } catch (error) {
        console.error(`Guarded teardown could not close ${label}: ${error.message}`);
        if (fallback) {
            try {
                await fallback();
                console.warn(`Guarded teardown used the owned-resource fallback for ${label}.`);
            } catch (fallbackError) {
                console.error(`Guarded teardown fallback failed for ${label}: ${fallbackError.message}`);
            }
        }
        return !timedOut;
    } finally {
        clearTimeout(timer);
    }
}

function closeHttpServer(server, timeoutMs) {
    return boundedTeardown("fixture HTTP server", () => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        // Force only this test-owned server's sockets closed after it stops accepting requests.
        server.closeAllConnections?.();
    }), async () => {
        server.closeAllConnections?.();
        if (server.listening) await new Promise(resolve => server.close(() => resolve()));
    }, timeoutMs);
}

function closeBrowser(browser, timeoutMs) {
    return boundedTeardown("test-owned Chromium", () => browser.close(), async () => {
        const child = browser.process?.();
        if (child && child.exitCode === null && child.signalCode === null) {
            child.kill("SIGTERM");
            await new Promise(resolve => {
                if (child.exitCode !== null || child.signalCode !== null) return resolve();
                child.once("exit", resolve);
                setTimeout(resolve, 5000).unref();
            });
        }
    }, timeoutMs);
}

module.exports = { boundedTeardown, closeBrowser, closeHttpServer };
