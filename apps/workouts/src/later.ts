/// <reference types="vite/client" />
// What Workouts reads after its first screen: the list opens without the exercises, the plans and the workout under way,
// which are read soon after.
import { laterPart } from "@mini/kit";

export const ExercisePage = laterPart(() => import("./ExercisesTab").then((m) => m.ExercisePage), { soon: true });
export const ExercisesTab = laterPart(() => import("./ExercisesTab").then((m) => m.ExercisesTab), { soon: true });
export const Now = laterPart(() => import("./Now").then((m) => m.Now), { soon: true });
export const PlanForm = laterPart(() => import("./Plans").then((m) => m.PlanForm), { soon: true });
export const PlansTab = laterPart(() => import("./Plans").then((m) => m.PlansTab), { soon: true });
export const EditWorkout = laterPart(() => import("./WorkoutPage").then((m) => m.EditWorkout), { soon: true });
export const WorkoutPage = laterPart(() => import("./WorkoutPage").then((m) => m.WorkoutPage), { soon: true });

export const ImportWorkouts = laterPart(() => import("./ImportWorkouts").then((m) => m.ImportWorkouts));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [ExercisePage, ExercisesTab, ImportWorkouts, Now, PlanForm, PlansTab, EditWorkout, WorkoutPage]) await part.ready().catch(() => {});
