import { Component, type ReactNode } from 'react';

/* If a screen ever fails to draw, the person sees this instead of a blank page (the seventh review, F3). Nothing is
   lost by reloading: every save is on the server, and a save whose answer was lost is answered again, not repeated. */
export class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err: unknown) { console.error('[rewards] screen failed', err); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="boot">
        <div className="login__card login__card--closed">
          <h1 className="login__title">Something went wrong</h1>
          <button className="btn btn--primary btn--big btn--block" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
