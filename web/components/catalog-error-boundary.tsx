'use client';
import { Component, type ReactNode } from 'react';

export class CatalogErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main className="catalog-recovery" role="alert">
      <h1>The dictionary could not be displayed.</h1>
      <p>Reload to try again. If this continues, check the extracted snapshot.</p>
      <button onClick={() => window.location.reload()}>Reload dictionary</button>
    </main>;
    return this.props.children;
  }
}
