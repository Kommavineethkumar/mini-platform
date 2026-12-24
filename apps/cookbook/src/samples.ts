// Plain dishes to begin with, from different kitchens, to pick a first week of dinners from. Written for Cookbook.
import type { DishFields } from "./dish";

export const SAMPLES: (DishFields & { name: string })[] = [
  {
    name: "Red lentil soup with lemon", serves: 4, minutes: 35, tags: ["soup", "vegetarian"],
    ingredients: ["2 tbsp olive oil", "1 onion, chopped", "2 carrots, sliced", "2 cloves garlic, crushed", "1 tsp ground cumin", "250 g red lentils, rinsed", "1.2 l vegetable stock", "1 lemon", "Salt to taste"],
    steps: [
      "Warm the oil in a large pot. Cook the onion and carrots over a medium heat until soft, about 8 minutes.",
      "Stir in the garlic and cumin and cook for 1 minute, until they smell good.",
      "Add the lentils and stock. Bring to the boil, then simmer for 20 minutes, until the lentils fall apart.",
      "Blend it smooth or leave it as it is. Squeeze in the lemon, taste, and add salt.",
    ],
    notes: "Good with bread. It gets thicker in the fridge: add a little water when you warm it.",
  },
  {
    name: "Paneer and peas", serves: 3, minutes: 30, tags: ["vegetarian", "quick"],
    ingredients: ["2 tbsp oil", "1 tsp cumin seeds", "1 large onion, finely chopped", "1 tbsp ginger garlic paste", "3 tomatoes, chopped", "½ tsp turmeric", "1 tsp garam masala", "200 g frozen peas", "250 g paneer, cubed", "1 handful coriander, chopped", "Salt to taste"],
    steps: [
      "Heat the oil and let the cumin seeds sizzle for a few seconds.",
      "Add the onion and fry until golden. Stir in the ginger garlic paste for 1 minute.",
      "Add the tomatoes, turmeric and salt. Cook until the tomatoes are soft and the oil shows at the edges, about 8 minutes.",
      "Add the peas and a cup of water and simmer for 5 minutes.",
      "Stir in the paneer and garam masala, warm through for 3 minutes, and scatter the coriander on top.",
    ],
    notes: "Eat it with roti or rice.",
  },
  {
    name: "Egg fried rice", serves: 2, minutes: 15, tags: ["quick"],
    ingredients: ["2 tbsp oil", "3 eggs, beaten", "4 spring onions, sliced", "1 carrot, finely diced", "400 g cooked rice, cold", "2 tbsp soy sauce", "1 tsp sesame oil"],
    steps: [
      "Heat half of the oil in a wide pan. Scramble the eggs until just set, then take them out.",
      "Add the rest of the oil. Fry the spring onions and carrot for 2 minutes.",
      "Add the rice, break up the lumps, and fry over a high heat for 4 minutes.",
      "Stir in the soy sauce, sesame oil and eggs, and serve at once.",
    ],
    notes: "Rice from the day before works best.",
  },
  {
    name: "Tomato pasta with basil", serves: 2, minutes: 20, tags: ["vegetarian", "quick"],
    ingredients: ["2 tbsp olive oil", "2 cloves garlic, sliced", "400 g tinned tomatoes", "200 g spaghetti", "1 handful basil", "40 g parmesan, grated", "Salt to taste"],
    steps: [
      "Put a large pot of salted water on to boil.",
      "Warm the oil in a pan and cook the garlic gently for 1 minute. Add the tomatoes and a pinch of salt, and simmer while the pasta cooks.",
      "Cook the spaghetti until just done. Keep a cup of its water.",
      "Toss the pasta in the sauce with a splash of that water. Tear in the basil and serve with the parmesan.",
    ],
    notes: "A pinch of sugar helps when the tomatoes are sharp.",
  },
  {
    name: "Black bean tacos", serves: 2, minutes: 20, tags: ["vegetarian", "quick"],
    ingredients: ["1 tbsp oil", "1 red onion, sliced", "1 tsp ground cumin", "400 g tinned black beans, drained", "1 avocado", "1 lime", "6 tortillas", "1 handful coriander, chopped", "Salt to taste"],
    steps: [
      "Heat the oil and cook the onion until soft, about 5 minutes. Stir in the cumin.",
      "Add the beans with a splash of water. Warm them for 5 minutes and crush some of them with a fork.",
      "Mash the avocado with half of the lime and a pinch of salt.",
      "Warm the tortillas in a dry pan. Fill them with beans, avocado and coriander, and squeeze over the rest of the lime.",
    ],
  },
  {
    name: "Roast chicken with potatoes", serves: 4, minutes: 60, tags: ["one tray"],
    ingredients: ["1 kg potatoes, in chunks", "8 chicken thighs", "2 onions, in wedges", "3 tbsp olive oil", "1 tsp paprika", "1 lemon", "Salt to taste"],
    steps: [
      "Heat the oven to 200 °C.",
      "Turn the potatoes and onions in most of the oil and some salt, in a large tray.",
      "Rub the chicken with the paprika, salt and the rest of the oil, and lay it on top, skin up.",
      "Roast for 45 minutes, until the skin is crisp and the juices run clear. Squeeze the lemon over it.",
    ],
    notes: "What is left is good cold the next day.",
  },
  {
    name: "Baked salmon with rice and beans", serves: 2, minutes: 30, tags: ["fish"],
    ingredients: ["150 g rice", "2 salmon fillets", "200 g green beans", "1 tbsp olive oil", "1 lemon", "Salt to taste"],
    steps: [
      "Heat the oven to 200 °C and put the rice on to cook.",
      "Lay the salmon and the beans in a tray. Add the oil, some salt and half of the lemon in slices.",
      "Bake for 12 to 15 minutes, until the salmon comes apart easily.",
      "Serve on the rice, with the rest of the lemon squeezed over it.",
    ],
  },
  {
    name: "Chickpea curry", serves: 4, minutes: 30, tags: ["vegetarian"],
    ingredients: ["2 tbsp oil", "1 onion, chopped", "2 cloves garlic, crushed", "1 tbsp curry powder", "400 g tinned tomatoes", "400 ml coconut milk", "800 g tinned chickpeas, drained", "200 g spinach", "300 g rice", "Salt to taste"],
    steps: [
      "Heat the oil and cook the onion until golden, about 8 minutes. Stir in the garlic and curry powder for 1 minute.",
      "Add the tomatoes, coconut milk and chickpeas. Simmer for 15 minutes. Cook the rice meanwhile.",
      "Stir in the spinach until it wilts, and add salt.",
      "Serve with the rice.",
    ],
    notes: "It freezes well.",
  },
];
