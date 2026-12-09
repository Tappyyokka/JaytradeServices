export function resaleFields(values) {
  return Object.fromEntries(
    [
      "name",
      "category",
      "brand",
      "condition",
      "price",
      "location",
      "description",
      "negotiable",
      "images",
    ].map(key => [key, values[key]])
  );
}