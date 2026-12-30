import { Merge, Scissors, RotateCw } from 'lucide-react';
import { t } from '../../i18n/instance';
import type { PdfToolMode } from '../../pdf/pdfTools';
import { RibbonButton } from './RibbonButton';
import { RibbonGroup } from './RibbonGroup';
import { commandRow } from './shared';

export function PdfToolsPane({ onOpen }: { onOpen?: (mode: PdfToolMode) => void }) {
  return commandRow(
    <RibbonGroup label={t('ribbon.tools')}>
      <RibbonButton
        large
        title={t('ribbon.mergePdfs')}
        label={t('ribbon.mergePdfs')}
        icon={<Merge size={22} />}
        onClick={() => onOpen?.('merge')}
      />
      <RibbonButton
        large
        title={t('ribbon.extractPages')}
        label={t('ribbon.extractPages')}
        icon={<Scissors size={22} />}
        onClick={() => onOpen?.('split')}
      />
      <RibbonButton
        large
        title={t('ribbon.rotatePage')}
        label={t('ribbon.rotatePage')}
        icon={<RotateCw size={22} />}
        onClick={() => onOpen?.('rotate')}
      />
    </RibbonGroup>,
  );
}
