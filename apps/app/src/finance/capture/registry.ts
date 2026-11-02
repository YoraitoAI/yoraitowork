export type RegistryLike = {
  list(): Array<{ name: string }>;
  get(name: string): { name: string } | undefined;
};
