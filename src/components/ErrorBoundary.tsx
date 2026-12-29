import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ATLAS ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-[#0b1117] text-slate-100 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#111822] p-6 space-y-4">
            <h1 className="text-lg font-semibold text-rose-400">Application Error</h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              ATLAS encountered an unexpected issue while displaying your workspace.
            </p>
            <p className="font-mono text-xs text-slate-400 break-words rounded-lg bg-[#0b1117] p-3 border border-slate-800">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-lg bg-sky-500 text-slate-950 font-semibold text-sm hover:bg-sky-400 transition-colors cursor-pointer"
            >
              Reload ATLAS
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
