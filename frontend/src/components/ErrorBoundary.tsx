import { Component, type ReactNode } from "react";
import { Button } from "./ui/Button";
import { Logo } from "./Logo";
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(
    previous: Readonly<{ children: ReactNode; resetKey?: string }>,
  ) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }
  render() {
    if (this.state.failed)
      return (
        <div className="route-loading min-h-[100dvh]" role="alert">
          <Logo size="lg" />
          <h1>This view couldn’t open</h1>
          <p>
            Your saved projects are still available. Try opening this view
            again.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="primary"
              onClick={() => this.setState({ failed: false })}
            >
              Try again
            </Button>
            <a className="ui-button ui-button--secondary" href="/gallery">
              Back to gallery
            </a>
          </div>
        </div>
      );
    return this.props.children;
  }
}
