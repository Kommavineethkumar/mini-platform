// On Today, in the place of the hour that is on by the clock: the hour being worked on, with its time, one press from its page.
import type { Row } from "../core";
import { useProjects } from "../projects/useProjects";
import { useMinute } from "../TodayGlance";
import { isOn, leftOf, minutesWord, readSteps, type Timer } from "./workModel";
import "./work.css";

export function WorkCard({ hour, timer, onOpen, onClose }: { hour: Row; timer: Timer; onOpen: () => void; onClose: () => void }) {
  const now = useMinute(), on = isOn(timer), left = Math.ceil(leftOf(timer, now) / 60_000), name = String(hour.intention), steps = readSteps(hour.steps), project = useProjects().of(hour);
  const words = timer.state === "over" ? "Time is up" : timer.state === "finished" ? "Finished" : timer.state === "paused" ? "Paused" : "Working on";
  return <section class="now-card wk-card mini-tone" data-tone={project?.color} data-flip-key="now" aria-label="The hour you are working on">
    <p class="now-head"><span class="now-label">{words}</span><strong dir="auto">{name}</strong>
      <span class="now-acts">{on ? <button type="button" class="primary" aria-label={`Open ${name}`} onClick={onOpen}>Open</button> : <><button type="button" aria-label={`Go on with ${name}`} onClick={onOpen}>Go on</button><button type="button" class="primary" aria-label={`Close out ${name} now`} onClick={onClose}>Close out</button></>}</span></p>
    {on && <progress max={timer.minutes} value={timer.minutes - left} aria-label="Time used" aria-valuetext={`${minutesWord(left)} left`}/>}
    {(on || steps.length > 0) && <p class="now-meta quiet"><span>{steps.length > 0 && `${steps.filter(s => s.done).length} of ${steps.length} steps done`}</span>{on && <span>{minutesWord(left)} left</span>}</p>}
  </section>;
}
