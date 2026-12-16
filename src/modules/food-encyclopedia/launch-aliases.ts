/**
 * Alternative names for all 30 launch articles (waves 1 to 4).
 *
 * A menu link appears when a dish on a menu has exactly the same name, ignoring case, as a published
 * dish's title or alias (see app_private.food_public_menu_matches). So every alias has to mean the
 * same dish: a spelling variant, a native-script name, or a well-known second name.
 *
 * Leave out anything narrower ("chicken biryani") or broader ("dosa"). It would send diners to an
 * article about a different dish. Only the twelve dishes can ever drive a menu link; the aliases for
 * ingredients, cuisines, comparisons and terms help Atlas search only, because menus match dishes only.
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
  // Wave 3 (search only: menu links match dishes)
  saffron: ["kesar", "केसर", "زعفران"],
  "basmati-rice": ["basmati", "बासमती"],
  chickpeas: ["chickpea", "garbanzo", "garbanzo beans"],
  turmeric: ["haldi", "हल्दी"],
  tahini: ["tahina", "tahin", "طحينة"],
  levantine: ["levantine cuisine", "levantine food", "food of the levant"],
  italian: ["italian cuisine", "italian food", "cuisine of italy"],
  japanese: ["japanese cuisine", "japanese food", "cuisine of japan"],
  // Wave 4: comparisons are searched the way people ask the question; terms by their other spellings
  "biryani-vs-pulao": [
    "pulao vs biryani",
    "biryani versus pulao",
    "difference between biryani and pulao",
  ],
  "paneer-vs-tofu": ["tofu vs paneer", "paneer versus tofu", "difference between paneer and tofu"],
  "shawarma-vs-doner": [
    "shawarma vs doner",
    "doner vs shawarma",
    "döner vs shawarma",
    "difference between shawarma and doner",
  ],
  "naan-vs-roti": ["roti vs naan", "naan versus roti", "difference between naan and roti"],
  tandoor: ["tandoor oven", "tandoori oven", "तंदूर"],
  "dum-cooking": ["dum style cooking", "dum cooking technique", "दम"],
  "al-dente": ["al-dente"],
  umami: ["fifth taste", "うま味", "旨味"],
};
