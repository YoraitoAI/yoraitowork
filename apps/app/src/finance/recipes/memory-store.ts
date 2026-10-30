import type { Recipe, RecipeStore } from "./types";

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
