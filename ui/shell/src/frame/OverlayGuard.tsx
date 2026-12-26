// A layer that breaks while it opens says so and closes. Without this a failure in the search bar left nothing on screen and the
// keys dead: the shell believed the bar was open, so the next press only closed what nobody could see.
import { Component, type ComponentChildren } from "preact";
import { toast } from "../state/store";

export class OverlayGuard extends Component<{ name: string; close: () => void; children: ComponentChildren }, { broke: boolean }> {
  state = { broke: false };
  componentDidCatch(e: unknown): void {
    console.error(`[mini] "${this.props.name}" crashed`, e);
    this.setState({ broke: true });
    this.props.close();
    toast(`${this.props.name} had to close because of a problem. Your work is not affected.`, { icon: "warn" });
  }
  render() { return this.state.broke ? null : this.props.children; }
}
