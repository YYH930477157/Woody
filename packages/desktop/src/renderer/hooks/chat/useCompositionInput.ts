import { configService } from '@/common/config/configService';
import { useEffect, useRef, useState } from 'react';

// Touch-first devices (phones, tablets) have no practical Shift+Enter on the
// on-screen keyboard, so Enter must insert a newline there; the send button sends.
// Viewport width is deliberately not used: narrow desktop windows keep Enter-to-send.
const isTouchPrimaryInput = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * Whether this keydown sends the message under the user's send key: Enter, or
 * Cmd/Ctrl+Enter in "modifier" mode. Shift+Enter and touch-first devices insert a
 * newline instead.
 */
export const isSendKeyEvent = (e: React.KeyboardEvent, useModifier: boolean): boolean => {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  if (isTouchPrimaryInput()) return false;
  const hasModifier = Boolean(e.metaKey || e.ctrlKey);
  return useModifier ? hasModifier : !hasModifier;
};

/** The user's send key preference: true when Cmd/Ctrl+Enter sends and Enter adds a newline. */
export const useSendKeyModifier = (): boolean => {
  const [modifier, setModifier] = useState(() => configService.get('input.sendKey') === 'modifier');
  useEffect(() => {
    setModifier(configService.get('input.sendKey') === 'modifier');
    return configService.subscribe('input.sendKey', (value) => setModifier(value === 'modifier'));
  }, []);
  return modifier;
};

/**
 * 共享的输入法合成事件处理hook
 * 消除SendBox组件和GUID页面中的IME处理重复代码
 */
export const useCompositionInput = () => {
  const isComposing = useRef(false);
  const [isComposingState, setIsComposingState] = useState(false);
  const sendKeyModifierRef = useRef(configService.get('input.sendKey') === 'modifier');

  useEffect(() => {
    sendKeyModifierRef.current = configService.get('input.sendKey') === 'modifier';
    return configService.subscribe('input.sendKey', (value) => {
      sendKeyModifierRef.current = value === 'modifier';
    });
  }, []);

  const compositionHandlers = {
    onCompositionStartCapture: () => {
      isComposing.current = true;
      setIsComposingState(true);
    },
    onCompositionEndCapture: () => {
      isComposing.current = false;
      setIsComposingState(false);
    },
  };

  const createKeyDownHandler = (
    onEnterPress: () => void,
    onKeyDownIntercept?: (e: React.KeyboardEvent) => boolean,
    sendKeyModifier?: boolean
  ) => {
    return (e: React.KeyboardEvent) => {
      // Safari can dispatch compositionend before the keydown that confirms
      // the IME candidate, so the ref may already be false at this point.
      if (isComposing.current || e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229) return;
      if (onKeyDownIntercept?.(e)) return;
      if (isSendKeyEvent(e, sendKeyModifier ?? sendKeyModifierRef.current)) {
        e.preventDefault();
        onEnterPress();
      }
    };
  };

  return {
    isComposing,
    isComposingState,
    compositionHandlers,
    createKeyDownHandler,
  };
};
