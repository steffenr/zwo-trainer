let data;
export async function engineData() {
  data ??= await fetch(new URL('./data.json', import.meta.url)).then((r) => r.json());
  return data;
}
