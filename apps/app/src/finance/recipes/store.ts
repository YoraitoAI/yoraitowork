import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Recipe } from "./types";

export interface RecipeStore {
  save(recipe: Recipe): Promise<Recipe>;
  get(id: string, version?: number): Promise<Recipe | null>;
  list(): Promise<Recipe[]>;
}

export class MemoryRecipeStore implements RecipeStore {
  private readonly recipes = new Map<string, Recipe>();

  async save(recipe: Recipe): Promise<Recipe> {
    this.recipes.set(`${recipe.id}@${recipe.version}`, structuredClone(recipe));
    return structuredClone(recipe);
  }

  async get(id: string, version?: number): Promise<Recipe | null> {
    if (version !== undefined) {
      const exact = this.recipes.get(`${id}@${version}`);
      return exact ? structuredClone(exact) : null;
    }
    const versions = [...this.recipes.values()].filter((recipe) => recipe.id === id).sort((a, b) => b.version - a.version);
    return versions[0] ? structuredClone(versions[0]) : null;
  }

  async list(): Promise<Recipe[]> {
    const latest = new Map<string, Recipe>();
    for (const recipe of this.recipes.values()) {
      const current = latest.get(recipe.id);
      if (!current || recipe.version > current.version) latest.set(recipe.id, structuredClone(recipe));
    }
    return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

/** Server/dev store. One JSON file per recipe version under `<dir>/<id>/v<version>.json`. */
export class FileRecipeStore implements RecipeStore {
  constructor(private readonly root: string) {}

  private path(id: string, version: number): string {
    return join(this.root, id, `v${version}.json`);
  }

  async save(recipe: Recipe): Promise<Recipe> {
    await mkdir(join(this.root, recipe.id), { recursive: true });
    await writeFile(this.path(recipe.id, recipe.version), `${JSON.stringify(recipe, null, 2)}\n`, "utf8");
    return recipe;
  }

  async get(id: string, version?: number): Promise<Recipe | null> {
    if (version !== undefined) {
      try {
        return JSON.parse(await readFile(this.path(id, version), "utf8")) as Recipe;
      } catch {
        return null;
      }
    }
    const versions = await this.list();
    return versions.find((recipe) => recipe.id === id) ?? null;
  }

  async list(): Promise<Recipe[]> {
    const latest = new Map<string, Recipe>();
    let ids: string[] = [];
    try {
      ids = (await readdir(this.root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
    for (const id of ids) {
      let files: string[] = [];
      try {
        files = (await readdir(join(this.root, id))).filter((file) => /^v\d+\.json$/.test(file));
      } catch {
        continue;
      }
      for (const file of files) {
        try {
          const recipe = JSON.parse(await readFile(join(this.root, id, file), "utf8")) as Recipe;
          const current = latest.get(recipe.id);
          if (!current || recipe.version > current.version) latest.set(recipe.id, recipe);
        } catch {
          // A corrupt version never masks a good one.
        }
      }
    }
    return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
