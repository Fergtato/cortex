import { test } from "node:test";
import assert from "node:assert/strict";
import { backTarget } from "../../../packages/ui/src/back.ts";

// The phone top bar's back button.

test("start page has no back", () => assert.equal(backTarget([{ label: "Projects" }], true), null));
test("deeper page goes back in history when it can", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], true), "history"));
test("opened directly: back goes to the parent crumb", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], false), "/projects"));

// Switching apps reopens an app where it was left (an inner page); its back
// button must go up within the app, not back through history to the other app.
const shed = [{ label: "Projects", to: "/projects" }, { label: "Shed" }];
test("came from another app: back goes up to the app's start", () => assert.equal(backTarget(shed, true, "/lists/l/home"), "/projects"));
test("came from the same app: back goes through history", () => assert.equal(backTarget(shed, true, "/projects?view=board"), "history"));
test("app root path counts as the same app", () => assert.equal(backTarget(shed, true, "/projects"), "history"));
