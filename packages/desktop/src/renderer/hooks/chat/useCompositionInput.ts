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
      if (e.key !== 'Enter' || e.shiftKey) return;
      if (isTouchPrimaryInput()) return;

      const hasModifier = Boolean(e.metaKey || e.ctrlKey);
      const useModifier = sendKeyModifier ?? sendKeyModifierRef.current;
      if (useModifier ? hasModifier : !hasModifier) {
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
