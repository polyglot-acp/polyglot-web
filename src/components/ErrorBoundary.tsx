import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Polyglot Web render error:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="gate-backdrop">
          <div className="gate-card">
            <div className="pill accent mono">POLYGLOT · RECOVERY</div>
            <h1>Something went wrong</h1>
            <p>{this.state.error.message || "Unexpected rendering error"}</p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn-primary"
                onClick={() => this.setState({ error: null })}
              >
                Retry
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
