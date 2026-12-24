// Common chores to pick from, with a rhythm that suits most homes. Pure data; each can be changed once it is added.

export interface Idea { name: string; rhythm: string; place: string; months?: number[] }

const group = (place: string, ideas: [name: string, rhythm: string, months?: number[]][]): { place: string; ideas: Idea[] } =>
  ({ place, ideas: ideas.map(([name, rhythm, months]) => ({ name, rhythm, place, ...(months ? { months } : {}) })) });

export const IDEAS: readonly { place: string; ideas: Idea[] }[] = [
  group("Home", [
    ["Wash the bed sheets", "every 2 weeks"],
    ["Vacuum the floors", "every week"],
    ["Test the smoke alarms", "every month"],
    ["Change the air filter", "every 3 months"],
    ["Clean the windows", "every 3 months"],
    ["Turn the mattress", "every 6 months"],
    ["Service the boiler", "every year"],
    ["Clear the gutters", "every year"],
  ]),
  group("Kitchen", [
    ["Descale the kettle", "every 2 months"],
    ["Change the water filter", "every 3 months"],
    ["Clean the dishwasher filter", "every month"],
    ["Clean the oven", "every 3 months"],
    ["Clean out the fridge", "every month"],
    ["Defrost the freezer", "every year"],
  ]),
  group("Car", [
    ["Check the tyre pressure", "every month"],
    ["Check the oil", "every month"],
    ["Wash the car", "every month"],
    ["Service the car", "every year"],
  ]),
  group("Devices", [
    ["Back up the laptop", "every week"],
    ["Back up phone photos", "every month"],
    ["Install software updates", "every month"],
    ["Clean the vacuum cleaner filter", "every 2 months"],
  ]),
  group("Garden", [
    ["Mow the lawn", "every 2 weeks", [4, 5, 6, 7, 8, 9, 10]],
    ["Water the house plants", "every week"],
    ["Feed the plants", "every month", [3, 4, 5, 6, 7, 8, 9]],
    ["Trim the hedge", "every 6 months"],
  ]),
  group("Pets", [
    ["Wash the pet bed", "every 2 weeks"],
    ["Flea and tick treatment", "every month"],
    ["Clean the fish tank", "every 2 weeks"],
    ["Book a vet check-up", "every year"],
  ]),
];

/** For the shared list: what comes round where people work together, before what suits a home. */
export const SHARED_IDEAS: typeof IDEAS = [
  group("Office", [
    ["Empty the dishwasher", "every day"],
    ["Wipe the whiteboards", "every week"],
    ["Clean the coffee machine", "every week"],
    ["Take out the recycling", "every week"],
    ["Throw out old food from the fridge", "every week"],
    ["Water the office plants", "every week"],
    ["Order coffee and tea", "every 2 weeks"],
    ["Check the first aid kit", "every 3 months"],
  ]),
  ...IDEAS,
];

/** The few the first screen offers. */
export const STARTERS: readonly Idea[] = ["Change the water filter", "Wash the bed sheets", "Back up the laptop"]
  .flatMap((name) => IDEAS.flatMap((g) => g.ideas).filter((i) => i.name === name));
