// Three plain dishes to begin with, from different kitchens. Written for Cookbook.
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
];
