/**
 * Proposed aliases for the twelve launch dishes (waves 1 and 2). Menu links match a menu dish name
 * to a published dish by exact, case-insensitive title or alias (app_private.food_public_menu_matches),
 * so each alias must name the SAME dish: spelling and transliteration variants, native-script names
 * and the dish's common alternative name. Do not add narrower variants ("chicken biryani") or broader
 * words ("dosa"): they would link a different dish to this article. Reviewers confirm every alias
 * against the sources before submission; these are proposals, not verified claims.
 */
export const launchAliases: Readonly<Record<string, readonly string[]>> = {
  // Wave 1
  biryani: ["biriyani", "briyani", "biryani rice", "बिरयानी"],
  "paneer-tikka": ["paneer tikka starter", "पनीर टिक्का"],
  "masala-dosa": ["masala dosai", "masala dose", "मसाला डोसा"],
  // Wave 2
  "butter-chicken": ["murgh makhani", "chicken makhani", "बटर चिकन"],
  samosa: ["samosas", "समोसा"],
  "dal-makhani": ["dal makhni", "daal makhani", "dahl makhani", "दाल मखनी"],
  falafel: ["felafel", "falafels", "فلافل"],
  shawarma: ["shwarma", "shawerma", "شاورما"],
  hummus: ["humus", "hummous", "houmous", "hommus", "حمص"],
  "pizza-margherita": ["margherita pizza"],
  ramen: ["ラーメン"],
  sushi: ["寿司", "すし"],
};
