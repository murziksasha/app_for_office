import {
  Merge,
  Scissors,
  RotateCw,
  Highlighter,
  MessageSquare,
  Type,
  PenTool,
  CheckSquare,
  FileText,
} from 'lucide-react';
import { t } from '../../i18n/instance';
import { emitPdfUiAction, type PdfToolMode } from '../../pdf/pdfTools';
import { RibbonButton } from './RibbonButton';
import { RibbonGroup } from './RibbonGroup';
import { commandRow } from './shared';

export function PdfToolsPane({ onOpen }: { onOpen?: (mode: PdfToolMode) => void }) {
  return commandRow(
    <>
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
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.review')}>
        <RibbonButton
          title={t('ribbon.pdfHighlight')}
          label={t('ribbon.pdfHighlight')}
          icon={<Highlighter size={14} />}
          onClick={() => emitPdfUiAction({ type: 'mode', tool: 'highlight' })}
        />
        <RibbonButton
          title={t('ribbon.pdfNote')}
          label={t('ribbon.pdfNote')}
          icon={<MessageSquare size={14} />}
          onClick={() => emitPdfUiAction({ type: 'mode', tool: 'note' })}
        />
        <RibbonButton
          title={t('ribbon.pdfFreeText')}
          label={t('ribbon.pdfFreeText')}
          icon={<Type size={14} />}
          onClick={() => emitPdfUiAction({ type: 'mode', tool: 'freetext' })}
        />
        <RibbonButton
          title={t('ribbon.pdfSignature')}
          label={t('ribbon.pdfSignature')}
          icon={<PenTool size={14} />}
          onClick={() => emitPdfUiAction({ type: 'mode', tool: 'signature' })}
        />
        <RibbonButton
          title={t('ribbon.pdfForms')}
          label={t('ribbon.pdfForms')}
          icon={<CheckSquare size={14} />}
          onClick={() => emitPdfUiAction({ type: 'open-forms' })}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.pdfOcr')}>
        <RibbonButton
          large
          title={t('ribbon.pdfOcr')}
          label={t('ribbon.pdfOcr')}
          icon={<FileText size={22} />}
          onClick={() => emitPdfUiAction({ type: 'run-ocr' })}
        />
      </RibbonGroup>
    </>,
  );
}
