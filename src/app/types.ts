export type ToastKind = 'info' | 'error' | 'success';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title?: string;
  message: string;
}

export type MenuTab = 'play' | 'custom';
