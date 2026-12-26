// What is read aloud while cooking, made for the ear, and with which voice.
import { expect, it } from "vitest";
import { forEar, pickVoice, sentences, stepAloud } from "../src/aloud";

it("says amounts and times as a person would", () => {
  expect(["250 g red lentils", "1 tbsp oil", "1½ tsp salt", "½ tsp turmeric", "2–3 cloves garlic", "1.2 l stock", "1 kg potatoes", "Bake at 200 °C for 12-15 min.", "¾ cup rice", "2 lb beef", "Add 5 large eggs", "1/2 onion", "1 1/2 cups milk", "10 g salt"].map(forEar)).toEqual([
    "250 grams red lentils", "1 tablespoon oil", "1 and a half teaspoons salt", "half a teaspoon turmeric", "2 to 3 cloves garlic", "1.2 litres stock", "1 kilo potatoes", "Bake at 200 degrees for 12 to 15 minutes", "three quarters of a cup rice", "2 pounds beef", "Add 5 large eggs", "half an onion", "1 and a half cups milk", "10 grams salt",
  ]);
});
it("says the number of the step, the step, and what goes in", () => {
  expect(stepAloud(2, 4, "Stir in the cumin", ["1 tsp ground cumin"])).toBe("Step 2. Stir in the cumin. You need 1 teaspoon ground cumin."); expect(stepAloud(1, 1, "Boil.", [])).toBe("Boil.");
});
it("goes sentence by sentence, and leaves a number whole", () => { expect(sentences("Step 1. Add 1.2 litres stock. Boil!")).toEqual(["Step 1.", "Add 1.2 litres stock.", "Boil!"]); });
it("takes a voice of this device for the language, and none that sends words away", () => {
  const v = (lang: string, localService = true, isDefault = false) => ({ lang, localService, default: isDefault }), all = [v("en-US", true, true), v("en-GB"), v("hi-IN"), v("ta-IN", false)];
  expect(pickVoice(all, "Boil the rice", "en-GB")?.lang).toBe("en-GB"); expect(pickVoice(all, "चावल उबालें", "en-GB")?.lang).toBe("hi-IN"); expect(pickVoice(all, "அரிசி", "en-GB")).toBeNull(); expect(pickVoice(all, "Boil the rice", "ta-IN")?.lang).toBe("en-US"); expect(pickVoice([], "Boil", "en")).toBeNull();
});
