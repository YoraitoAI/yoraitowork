import { createHmac, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app, safeStorage } from "electron";

const ROLES = ["admin", "preparer", "reviewer", "auditor"];
const jsonPath = () => path.join(app.getPath("userData"), "finance", "actors.json");
const keyPath = () => path.join(app.getPath("userData"), "finance", "actor-signing.key");
let actors = null;
let signingKey = null;

async function loadActors() {
  if (actors) return actors;
  try {
    const parsed = JSON.parse(await readFile(jsonPath(), "utf8"));
    actors = Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    actors = [];
  }
  if (!actors.length) {
    const name = os.userInfo().username;
    actors = [{ id: name, name, roles: [...ROLES] }];
    await persistActors();
  }
  return actors;
}

async function persistActors() {
  const file = jsonPath();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, JSON.stringify(actors, null, 2), { mode: 0o600 });
  await rename(temporary, file);
}

export async function financeLocalActor() {
  const list = await loadActors();
  const current = list.find((actor) => actor.name === os.userInfo().username) ?? list[0];
  return structuredClone(current);
}

export async function financeActorSaveRoles(roles) {
  if (!Array.isArray(roles) || roles.some((role) => !ROLES.includes(role))) throw new Error("Invalid finance role.");
  const list = await loadActors();
  const name = os.userInfo().username;
  const index = list.findIndex((actor) => actor.name === name);
  const next = { id: name, name, roles: [...new Set(roles)] };
  if (index === -1) list.push(next); else list[index] = next;
  actors = list;
  await persistActors();
  return structuredClone(next);
}

async function loadSigningKey() {
  if (signingKey) return signingKey;
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Operating-system secure storage is unavailable for approval signatures.");
  try {
    signingKey = Buffer.from(safeStorage.decryptString(await readFile(keyPath())), "base64");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    signingKey = randomBytes(32);
    const file = keyPath();
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, safeStorage.encryptString(signingKey.toString("base64")), { mode: 0o600 });
  }
  return signingKey;
}

export async function signActorDecision(value) {
  const key = await loadSigningKey();
  return createHmac("sha256", key).update(JSON.stringify(value)).digest("hex");
}

export async function financeActorEnv() {
  const actor = await financeLocalActor();
  const key = await loadSigningKey();
  return {
    YORAITO_ACTOR_ID: actor.id,
    YORAITO_ACTOR_NAME: actor.name,
    YORAITO_ACTOR_ROLES: actor.roles.join(","),
    YORAITO_ACTOR_SIGNING_KEY: key.toString("base64"),
    // Evidence packs are signed with an Ed25519 key kept in this folder (created on first export).
    YORAITO_PACK_SIGNING_KEY_DIR: path.join(app.getPath("userData"), "finance"),
  };
}
