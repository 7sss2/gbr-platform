import { Button, Group, Modal, Text } from '@mantine/core';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker, type Blocker } from 'react-router';

/** Blocks in-app navigation and tab close while `dirty`; call `release()` right before navigating away after a save. */
export function useUnsavedGuard(dirty: boolean): { blocker: Blocker; release: () => void } {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return undefined;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);
  const release = useCallback(() => { dirtyRef.current = false; }, []);
  return { blocker, release };
}

export function UnsavedModal({ blocker }: { blocker: Blocker }) {
  const { t } = useTranslation();
  const open = blocker.state === 'blocked';
  return (
    <Modal opened={open} onClose={() => blocker.reset?.()} title={t('admin.unsaved.title')} centered>
      <Text mb="md">{t('admin.unsaved.body')}</Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={() => blocker.reset?.()}>{t('admin.unsaved.stay')}</Button>
        <Button color="danger" onClick={() => blocker.proceed?.()}>{t('admin.unsaved.leave')}</Button>
      </Group>
    </Modal>
  );
}
