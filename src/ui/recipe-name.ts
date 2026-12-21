export function potionMixName(id: string): string | undefined {
  const prefix = "create:potion_mixing/";
  if (!id.startsWith(prefix)) return undefined;
  const [output, rest] = id.slice(prefix.length).split("_from_");
  if (!rest) return undefined;
  const [input, reagent] = rest.split("_with_");
  const name = (key: string) => key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return `${name(output)} from ${name(input)}${reagent ? ` with ${name(reagent)}` : ""}`;
}
