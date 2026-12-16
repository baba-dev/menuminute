/**
 * Alternative names for the launch articles: the twelve dishes (waves 1 and 2) plus paneer and
 * indian from wave 1.
 *
 * A menu link appears when a dish on a menu has exactly the same name, ignoring case, as a published
 * dish's title or alias (see app_private.food_public_menu_matches). So every alias has to mean the
 * same dish: a spelling variant, a native-script name, or a well-known second name.
 *
 * Leave out anything narrower ("chicken biryani") or broader ("dosa"). It would send diners to an
 * article about a different dish. Paneer and indian only help Atlas search, because menus match
 * dishes only.
 *
 * These are proposals. A reviewer checks each one against the sources before the article goes in.
 */
export const launchAliases: Readonly<Record<string, readonly string[]>> = {
  // Wave 1
  biryani: ["biriyani", "briyani", "biryani rice", "बिरयानी"],
  "paneer-tikka": ["paneer tikka starter", "पनीर टिक्का"],
  "masala-dosa": ["masala dosai", "masala dose", "मसाला डोसा"],
  paneer: ["panir", "पनीर"],
  indian: ["indian cuisine", "indian food", "cuisine of india"],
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
