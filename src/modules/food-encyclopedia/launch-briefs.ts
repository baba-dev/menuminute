import type { FoodKind } from "./contracts";
import { newEditorialDraft } from "./editorial-template";

export type LaunchBrief = { kind: FoodKind; slug: string; title: string; research: string };

/** Proposed topics, not verified articles or source claims. */
export const launchBriefs: readonly LaunchBrief[] = [
  {
    "kind": "dishes",
    "slug": "biryani",
    "title": "Biryani",
    "research": "Compare layered and regional rice preparations; distinguish disputed origins from documented practice."
  },
  {
    "kind": "dishes",
    "slug": "butter-chicken",
    "title": "Butter chicken",
    "research": "Describe sauce and cooking variations; distinguish restaurant practice from origin stories."
  },
  {
    "kind": "dishes",
    "slug": "paneer-tikka",
    "title": "Paneer tikka",
    "research": "Explain marination and grilling; distinguish paneer from tofu and qualify dairy disclosures."
  },
  {
    "kind": "dishes",
    "slug": "masala-dosa",
    "title": "Masala dosa",
    "research": "Research fermented batter, fillings, regional styles and serving customs."
  },
  {
    "kind": "dishes",
    "slug": "samosa",
    "title": "Samosa",
    "research": "Compare pastry and filling traditions; document historical uncertainty."
  },
  {
    "kind": "dishes",
    "slug": "dal-makhani",
    "title": "Dal makhani",
    "research": "Research lentil preparation and differences in dairy use."
  },
  {
    "kind": "dishes",
    "slug": "falafel",
    "title": "Falafel",
    "research": "Compare chickpea and fava bean traditions and contested origin claims."
  },
  {
    "kind": "dishes",
    "slug": "shawarma",
    "title": "Shawarma",
    "research": "Explain spit-roasting and variations without equating it with all wraps."
  },
  {
    "kind": "dishes",
    "slug": "hummus",
    "title": "Hummus",
    "research": "Explain chickpea and tahini preparations and document regional variation."
  },
  {
    "kind": "dishes",
    "slug": "pizza-margherita",
    "title": "Pizza Margherita",
    "research": "Distinguish documented Neapolitan practice from disputed anecdotes."
  },
  {
    "kind": "dishes",
    "slug": "ramen",
    "title": "Ramen",
    "research": "Explain broth, noodles, regional styles and varied toppings."
  },
  {
    "kind": "dishes",
    "slug": "sushi",
    "title": "Sushi",
    "research": "Explain vinegared rice and forms without implying all sushi contains raw fish."
  },
  {
    "kind": "ingredients",
    "slug": "paneer",
    "title": "Paneer",
    "research": "Research coagulation, texture, cooking use and dairy context."
  },
  {
    "kind": "ingredients",
    "slug": "saffron",
    "title": "Saffron",
    "research": "Describe culinary use, flavor and authenticity without health claims."
  },
  {
    "kind": "ingredients",
    "slug": "basmati-rice",
    "title": "Basmati rice",
    "research": "Explain grain traits, cooking methods and geographically specific standards."
  },
  {
    "kind": "ingredients",
    "slug": "chickpeas",
    "title": "Chickpeas",
    "research": "Compare whole, flour and cooked uses across cuisines."
  },
  {
    "kind": "ingredients",
    "slug": "turmeric",
    "title": "Turmeric",
    "research": "Focus on culinary use and flavor; avoid therapeutic claims."
  },
  {
    "kind": "ingredients",
    "slug": "tahini",
    "title": "Tahini",
    "research": "Explain sesame paste, texture, uses and qualified allergen context."
  },
  {
    "kind": "cuisines",
    "slug": "indian",
    "title": "Indian cuisines",
    "research": "Show regional diversity rather than treating one menu as representative."
  },
  {
    "kind": "cuisines",
    "slug": "levantine",
    "title": "Levantine cuisines",
    "research": "Explore shared and distinct traditions without assigning disputed ownership."
  },
  {
    "kind": "cuisines",
    "slug": "italian",
    "title": "Italian cuisines",
    "research": "Describe regional staples and techniques using documented examples."
  },
  {
    "kind": "cuisines",
    "slug": "japanese",
    "title": "Japanese cuisines",
    "research": "Cover regional and seasonal traditions without broad dietary assumptions."
  },
  {
    "kind": "compare",
    "slug": "biryani-vs-pulao",
    "title": "Biryani vs pulao",
    "research": "Compare typical techniques and acknowledge overlapping regional usage."
  },
  {
    "kind": "compare",
    "slug": "paneer-vs-tofu",
    "title": "Paneer vs tofu",
    "research": "Compare source ingredients, preparation and texture without nutritional absolutes."
  },
  {
    "kind": "compare",
    "slug": "shawarma-vs-doner",
    "title": "Shawarma vs döner",
    "research": "Compare related cooking traditions and naming variation."
  },
  {
    "kind": "compare",
    "slug": "naan-vs-roti",
    "title": "Naan vs roti",
    "research": "Compare typical dough and cooking techniques, noting exceptions."
  },
  {
    "kind": "terms",
    "slug": "tandoor",
    "title": "Tandoor",
    "research": "Describe the oven, heat transfer and culinary applications."
  },
  {
    "kind": "terms",
    "slug": "dum-cooking",
    "title": "Dum cooking",
    "research": "Research sealed-vessel cooking, variants and historical uncertainty."
  },
  {
    "kind": "terms",
    "slug": "al-dente",
    "title": "Al dente",
    "research": "Explain texture and practical culinary usage across dishes."
  },
  {
    "kind": "terms",
    "slug": "umami",
    "title": "Umami",
    "research": "Explain the taste category and culinary examples without health claims."
  }
];

export function draftFromLaunchBrief(brief: LaunchBrief) {
  return {
    ...newEditorialDraft(brief.kind, brief.slug),
    title: brief.title,
    eyebrow: "ATLAS / RESEARCH IN PREPARATION",
    description: "Research pending. This guide must be independently sourced, written and reviewed before publication.",
    sourceUrls: [],
  };
}
