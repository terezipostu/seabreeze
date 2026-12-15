import * as React from 'react';
import type { ToastActionElement, ToastProps } from '@/components/ui/toast';

const TOAST_LIMIT = 1;
// Leave time for the close animation, then release the message and its callbacks.
const TOAST_REMOVE_DELAY = 1000;

type ToasterToast = ToastProps & {
  id: string;
  placement?: "top-start";
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: ToastActionElement;
};

const actionTypes = {
  ADD_TOAST: 'ADD_TOAST',
  UPDATE_TOAST: 'UPDATE_TOAST',
  DISMISS_TOAST: 'DISMISS_TOAST',
  REMOVE_TOAST: 'REMOVE_TOAST',
} as const;

let count = 0;

function genId() {
  count = (count + 1) % Number.MAX_SAFE_INTEGER;
  return count.toString();
}

type ActionType = typeof actionTypes;

type Action =
  | {
      type: ActionType['ADD_TOAST'];
      toast: ToasterToast;
    }
  | {
      type: ActionType['UPDATE_TOAST'];
      toast: Partial<ToasterToast>;
    }
  | {
      type: ActionType['DISMISS_TOAST'];
      toastId?: ToasterToast['id'];
    }
  | {
      type: ActionType['REMOVE_TOAST'];
      toastId?: ToasterToast['id'];
    };

interface State {
  toasts: ToasterToast[];
}

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case 'ADD_TOAST':
      return {
        ...state,
        toasts: [action.toast, ...state.toasts].slice(0, TOAST_LIMIT),
      };

    case 'UPDATE_TOAST':
      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === action.toast.id ? { ...t, ...action.toast } : t,
        ),
      };

    case 'DISMISS_TOAST': {
      const { toastId } = action;

      return {
        ...state,
        toasts: state.toasts.map((t) =>
          t.id === toastId || toastId === undefined
            ? {
                ...t,
                open: false,
              }
            : t,
        ),
      };
    }
    case 'REMOVE_TOAST':
      if (action.toastId === undefined) {
        return {
          ...state,
          toasts: [],
        };
      }
      return {
        ...state,
        toasts: state.toasts.filter((t) => t.id !== action.toastId),
      };
  }
};

const listeners = new Set<() => void>();
let memoryState: State = { toasts: [] };
let removal: ReturnType<typeof setTimeout> | undefined;

function dispatch(action: Action) {
  // Only the newest toast is retained. A late close/update from a replaced
  // toast must neither re-render the viewport nor dismiss its replacement.
  const current = memoryState.toasts[0];
  if (action.type !== 'ADD_TOAST') {
    const id = action.type === 'UPDATE_TOAST' ? action.toast.id : action.toastId;
    if (!current || (id !== undefined && current.id !== id)) return;
  }
  memoryState = reducer(memoryState, action);
  const next = memoryState.toasts[0];
  if (next?.open === false && (next.id !== current?.id || current.open !== false)) {
    clearTimeout(removal);
    removal = setTimeout(() => dispatch({ type: 'REMOVE_TOAST', toastId: next.id }), TOAST_REMOVE_DELAY);
  } else if (!next || next.open) {
    clearTimeout(removal);
    removal = undefined;
  }
  listeners.forEach(listener => listener());
}

type Toast = Omit<ToasterToast, 'id'>;

function toast({ ...props }: Toast) {
  const id = genId();

  const update = (props: ToasterToast) =>
    dispatch({
      type: 'UPDATE_TOAST',
      toast: { ...props, id },
    });
  const dismiss = () => dispatch({ type: 'DISMISS_TOAST', toastId: id });

  dispatch({
    type: 'ADD_TOAST',
    toast: {
      ...props,
      id,
      open: true,
      onOpenChange: (open) => {
        if (!open) dismiss();
      },
    },
  });

  return {
    id: id,
    dismiss,
    update,
  };
}

const actions = {
  toast,
  dismiss: (toastId?: string) => dispatch({ type: 'DISMISS_TOAST', toastId }),
};

// Senders (including AuthProvider) don't need to redraw when a message changes.
function useToast() {
  return actions;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const snapshot = () => memoryState.toasts;

export function useToasts() {
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

export { useToast, toast };
