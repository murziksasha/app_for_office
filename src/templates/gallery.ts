import type { JSONContent } from '@tiptap/core';
import type { Sheet } from '@fortune-sheet/core';
import type { PresentationModel, Slide, SlideElement } from '../types';
import { i18n } from '../i18n/instance';
import { TEMPLATES, type TemplateDefinition } from './index';

type Lang = 'en' | 'uk';
type Text = Record<Lang, string>;

const lang = (): Lang => (i18n.language?.toLowerCase().startsWith('uk') ? 'uk' : 'en');
const L = (text: Text): string => text[lang()];

// ---------- document helpers ----------
const run = (text: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const p = (text: string | JSONContent[]): JSONContent => ({
  type: 'paragraph',
  content: typeof text === 'string' ? (text ? [run(text)] : undefined) : text,
});
const h = (level: number, text: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [run(text)] });
const bold = (text: string) => run(text, [{ type: 'bold' }]);
const bullets = (items: string[]): JSONContent => ({
  type: 'bulletList',
  content: items.map((text) => ({ type: 'listItem', content: [p(text)] })),
});
const cell = (text: string, header = false): JSONContent => ({
  type: header ? 'tableHeader' : 'tableCell',
  content: [p(header ? [bold(text)] : text)],
});
const table = (rows: string[][]): JSONContent => ({
  type: 'table',
  content: rows.map((row, i) => ({ type: 'tableRow', content: row.map((c) => cell(c, i === 0)) })),
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

// ---------- sheet helpers ----------
type Cell = Record<string, unknown> | null;
const txt = (v: string, style: Record<string, unknown> = {}): Cell => ({ v, m: v, ...style });
const num = (v: number, style: Record<string, unknown> = {}): Cell => ({ v, m: String(v), ct: { fa: 'General', t: 'n' }, ...style });
const formula = (f: string, style: Record<string, unknown> = {}): Cell => ({ f, ct: { fa: 'General', t: 'n' }, ...style });
const head = (v: string): Cell => txt(v, { bl: 1, bg: '#f1f5f9' });

function sheet(id: string, name: string, rows: Cell[][]): Sheet[] {
  return [{ id, name, status: 1, order: 0, row: Math.max(30, rows.length + 10), column: 12, data: rows } as unknown as Sheet];
}

// ---------- slide helpers ----------
let elementSeq = 0;
const textEl = (text: string, x: number, y: number, width: number, height: number, style: Partial<SlideElement> = {}): SlideElement => ({
  id: `tpl-el-${++elementSeq}`,
  type: 'text',
  text,
  fontSize: 20,
  color: '#1e293b',
  x,
  y,
  width,
  height,
  align: 'left',
  ...style,
});
const rectEl = (x: number, y: number, width: number, height: number, fill: string): SlideElement => ({
  id: `tpl-el-${++elementSeq}`,
  type: 'rect',
  x,
  y,
  width,
  height,
  fill,
});
const slide = (id: string, title: string, elements: SlideElement[], background = '#ffffff'): Slide => ({ id, title, background, elements });

const gallery: TemplateDefinition[] = [
  {
    id: 'doc-blank',
    kind: 'document',
    titleKey: 'templates.blankDocTitle',
    descriptionKey: 'templates.blankDocDesc',
    getContent: () => doc(p('')),
  },
  {
    id: 'doc-letter',
    kind: 'document',
    titleKey: 'templates.letterDocTitle',
    descriptionKey: 'templates.letterDocDesc',
    getContent: () =>
      doc(
        p([bold(L({ en: 'Your Name', uk: 'Ваше ім’я' }))]),
        p(L({ en: 'Street, City, Postal code', uk: 'Вулиця, місто, індекс' })),
        p('email@example.com · +380 00 000 0000'),
        p(''),
        p(L({ en: 'Date', uk: 'Дата' })),
        p(''),
        p(L({ en: 'Recipient Name', uk: 'Ім’я адресата' })),
        p(L({ en: 'Company', uk: 'Компанія' })),
        p(''),
        p(L({ en: 'Dear Recipient,', uk: 'Шановний(а) адресате,' })),
        p(L({
          en: 'Write the purpose of your letter here. Keep the opening short and state clearly what you are asking for.',
          uk: 'Напишіть тут мету листа. Почніть коротко і чітко сформулюйте своє прохання.',
        })),
        p(L({
          en: 'Add the details, dates, and any documents you enclose.',
          uk: 'Додайте подробиці, дати та перелік документів, які додаєте.',
        })),
        p(''),
        p(L({ en: 'Sincerely,', uk: 'З повагою,' })),
        p(L({ en: 'Your Name', uk: 'Ваше ім’я' })),
      ),
  },
  {
    id: 'doc-invoice',
    kind: 'document',
    titleKey: 'templates.invoiceDocTitle',
    descriptionKey: 'templates.invoiceDocDesc',
    getContent: () =>
      doc(
        h(1, L({ en: 'Invoice', uk: 'Рахунок' })),
        p([bold(L({ en: 'Invoice No: ', uk: 'Рахунок №: ' })), run('INV-0001')]),
        p([bold(L({ en: 'Date: ', uk: 'Дата: ' })), run(L({ en: 'DD.MM.YYYY', uk: 'ДД.ММ.РРРР' }))]),
        p([bold(L({ en: 'Bill to: ', uk: 'Платник: ' })), run(L({ en: 'Client name, address', uk: 'Назва клієнта, адреса' }))]),
        table([
          [L({ en: 'Description', uk: 'Опис' }), L({ en: 'Qty', uk: 'К-сть' }), L({ en: 'Price', uk: 'Ціна' }), L({ en: 'Amount', uk: 'Сума' })],
          [L({ en: 'Service or product', uk: 'Послуга або товар' }), '1', '0.00', '0.00'],
          [L({ en: 'Service or product', uk: 'Послуга або товар' }), '1', '0.00', '0.00'],
          ['', '', L({ en: 'Total', uk: 'Разом' }), '0.00'],
        ]),
        p(''),
        p(L({ en: 'Payment details: bank, IBAN, due date.', uk: 'Реквізити для оплати: банк, IBAN, термін оплати.' })),
      ),
  },
  {
    id: 'doc-meeting-notes',
    kind: 'document',
    titleKey: 'templates.meetingDocTitle',
    descriptionKey: 'templates.meetingDocDesc',
    getContent: () =>
      doc(
        h(1, L({ en: 'Meeting Notes', uk: 'Протокол зустрічі' })),
        p([bold(L({ en: 'Date: ', uk: 'Дата: ' })), run('__________')]),
        p([bold(L({ en: 'Attendees: ', uk: 'Учасники: ' })), run('__________')]),
        h(2, L({ en: 'Agenda', uk: 'Порядок денний' })),
        bullets([L({ en: 'Topic 1', uk: 'Питання 1' }), L({ en: 'Topic 2', uk: 'Питання 2' })]),
        h(2, L({ en: 'Discussion', uk: 'Обговорення' })),
        p(L({ en: 'Notes from the discussion.', uk: 'Нотатки з обговорення.' })),
        h(2, L({ en: 'Decisions', uk: 'Рішення' })),
        bullets([L({ en: 'Decision 1', uk: 'Рішення 1' })]),
        h(2, L({ en: 'Action items', uk: 'Завдання' })),
        table([
          [L({ en: 'Task', uk: 'Завдання' }), L({ en: 'Owner', uk: 'Відповідальний' }), L({ en: 'Due', uk: 'Термін' })],
          ['', '', ''],
          ['', '', ''],
        ]),
      ),
  },
  {
    id: 'sheet-schedule',
    kind: 'spreadsheet',
    titleKey: 'templates.scheduleSheetTitle',
    descriptionKey: 'templates.scheduleSheetDesc',
    getContent: () => {
      const days: Text[] = [
        { en: 'Monday', uk: 'Понеділок' },
        { en: 'Tuesday', uk: 'Вівторок' },
        { en: 'Wednesday', uk: 'Середа' },
        { en: 'Thursday', uk: 'Четвер' },
        { en: 'Friday', uk: 'П’ятниця' },
      ];
      const rows: Cell[][] = [[head(L({ en: 'Time', uk: 'Час' })), ...days.map((d) => head(L(d)))]];
      for (let hour = 9; hour <= 17; hour++) {
        rows.push([txt(`${String(hour).padStart(2, '0')}:00`), null, null, null, null, null]);
      }
      return sheet('sheet-schedule-1', L({ en: 'Weekly Schedule', uk: 'Тижневий розклад' }), rows);
    },
  },
  {
    id: 'sheet-todo',
    kind: 'spreadsheet',
    titleKey: 'templates.todoSheetTitle',
    descriptionKey: 'templates.todoSheetDesc',
    getContent: () =>
      sheet('sheet-todo-1', L({ en: 'To-Do List', uk: 'Список справ' }), [
        [
          head(L({ en: 'Done', uk: 'Готово' })),
          head(L({ en: 'Task', uk: 'Завдання' })),
          head(L({ en: 'Priority', uk: 'Пріоритет' })),
          head(L({ en: 'Due', uk: 'Термін' })),
          head(L({ en: 'Notes', uk: 'Нотатки' })),
        ],
        [txt('☐'), txt(L({ en: 'First task', uk: 'Перше завдання' })), txt(L({ en: 'High', uk: 'Високий' })), null, null],
        [txt('☐'), txt(L({ en: 'Second task', uk: 'Друге завдання' })), txt(L({ en: 'Medium', uk: 'Середній' })), null, null],
        [txt('☑'), txt(L({ en: 'Finished task', uk: 'Виконане завдання' })), txt(L({ en: 'Low', uk: 'Низький' })), null, null],
      ]),
  },
  {
    id: 'sheet-sales',
    kind: 'spreadsheet',
    titleKey: 'templates.salesSheetTitle',
    descriptionKey: 'templates.salesSheetDesc',
    getContent: () => {
      const products: Array<[Text, number, number]> = [
        [{ en: 'Product A', uk: 'Товар А' }, 12, 25],
        [{ en: 'Product B', uk: 'Товар Б' }, 7, 40],
        [{ en: 'Product C', uk: 'Товар В' }, 20, 9.5],
      ];
      const rows: Cell[][] = [
        [
          head(L({ en: 'Product', uk: 'Товар' })),
          head(L({ en: 'Units', uk: 'Кількість' })),
          head(L({ en: 'Unit price', uk: 'Ціна за од.' })),
          head(L({ en: 'Revenue', uk: 'Виторг' })),
        ],
      ];
      products.forEach(([name, units, price], i) => {
        rows.push([txt(L(name)), num(units), num(price), formula(`=B${i + 2}*C${i + 2}`)]);
      });
      rows.push([
        txt(L({ en: 'Total', uk: 'Разом' }), { bl: 1 }),
        formula('=SUM(B2:B4)', { bl: 1 }),
        null,
        formula('=SUM(D2:D4)', { bl: 1 }),
      ]);
      return sheet('sheet-sales-1', L({ en: 'Sales Tracker', uk: 'Облік продажів' }), rows);
    },
  },
  {
    id: 'pres-blank',
    kind: 'presentation',
    titleKey: 'templates.blankPresTitle',
    descriptionKey: 'templates.blankPresDesc',
    getContent: (): PresentationModel => ({
      title: L({ en: 'Blank Presentation', uk: 'Порожня презентація' }),
      slideSize: '16:9',
      slides: [slide('blank-s1', L({ en: 'Title Slide', uk: 'Титульний слайд' }), [])],
    }),
  },
  {
    id: 'pres-album',
    kind: 'presentation',
    titleKey: 'templates.albumPresTitle',
    descriptionKey: 'templates.albumPresDesc',
    getContent: (): PresentationModel => {
      const caption = (n: number) => L({ en: `Photo ${n} — add a caption`, uk: `Фото ${n} — додайте підпис` });
      const placeholder = (n: number, x: number, y: number, w: number, hgt: number): SlideElement[] => [
        rectEl(x, y, w, hgt, '#e2e8f0'),
        textEl(caption(n), x, y + hgt + 1, w, 8, { fontSize: 14, color: '#475569', align: 'center' }),
      ];
      return {
        title: L({ en: 'Photo Album', uk: 'Фотоальбом' }),
        slideSize: '16:9',
        slides: [
          slide('album-s1', L({ en: 'Cover', uk: 'Обкладинка' }), [
            rectEl(0, 0, 100, 100, '#0f766e'),
            textEl(L({ en: 'Photo Album', uk: 'Фотоальбом' }), 10, 36, 80, 16, { fontSize: 48, bold: true, color: '#ffffff', align: 'center' }),
            textEl(L({ en: 'Summer 2027', uk: 'Літо 2027' }), 10, 56, 80, 10, { fontSize: 22, color: '#ccfbf1', align: 'center' }),
          ]),
          slide('album-s2', L({ en: 'Two photos', uk: 'Два фото' }), [...placeholder(1, 6, 12, 42, 64), ...placeholder(2, 52, 12, 42, 64)]),
          slide('album-s3', L({ en: 'Four photos', uk: 'Чотири фото' }), [
            ...placeholder(3, 6, 6, 42, 36),
            ...placeholder(4, 52, 6, 42, 36),
            ...placeholder(5, 6, 52, 42, 36),
            ...placeholder(6, 52, 52, 42, 36),
          ]),
        ],
      };
    },
  },
];

/** Display order per kind, blank templates first. */
const ORDER = [
  'doc-blank',
  'doc-letter',
  'doc-cover-letter',
  'doc-resume',
  'doc-report',
  'doc-invoice',
  'doc-meeting-notes',
  'doc-contract',
  'sheet-budget',
  'sheet-invoice',
  'sheet-schedule',
  'sheet-todo',
  'sheet-sales',
  'sheet-month',
  'pres-blank',
  'pres-pitch',
  'pres-report',
  'pres-album',
];

export function getGalleryTemplates(): TemplateDefinition[] {
  const all = [...TEMPLATES, ...gallery];
  return ORDER.map((id) => all.find((item) => item.id === id)).filter((item): item is TemplateDefinition => Boolean(item));
}

export function getGalleryTemplateById(id: string): TemplateDefinition | undefined {
  return getGalleryTemplates().find((item) => item.id === id);
}
