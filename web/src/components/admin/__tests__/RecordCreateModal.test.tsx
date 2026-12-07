import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRecord } from '../../../lib/admin/records';
import i18n from '../../../lib/i18n';
import { renderUi } from '../../../test/render';
import { RecordCreateModal, toInput } from '../RecordCreateModal';

vi.mock('../../../lib/admin/records', async (orig) => ({ ...(await orig<typeof import('../../../lib/admin/records')>()), createRecord: vi.fn(), uploadRecordPhoto: vi.fn() }));
vi.mock('../../../lib/admin/categories', () => ({ loadCategories: vi.fn().mockResolvedValue([{ id: 'c1', slug: 'sport', name: { en: 'Sport' } }]) }));
vi.mock('../../../lib/countries', () => ({ loadCountries: vi.fn().mockResolvedValue([{ value: 'KZ', label: 'Kazakhstan' }]) }));

beforeEach(() => { void i18n.changeLanguage('en'); vi.mocked(createRecord).mockReset(); });

const field = (key: string) => screen.getByLabelText(i18n.t(key), { exact: false });
const createButton = () => screen.getByRole('button', { name: i18n.t('admin.records.createSave') });
const CATEGORY = 'admin.records.field.category';

async function pickCategory(user: ReturnType<typeof userEvent.setup>) {
  const select = screen.getByRole('textbox', { name: new RegExp(i18n.t(CATEGORY)) });
  await user.click(select);
  // jsdom keeps Mantine's dropdown at display:none, so the option is queried with hidden:true in this select's own listbox
  await user.click(await within(document.getElementById(select.getAttribute('aria-controls')!)!).findByRole('option', { name: 'Sport', hidden: true }));
}

test('needs a holder, a category and an English title; optional fields are left out, so the country stays open', async () => {
  const user = userEvent.setup();
  // no country on the form: the server allocates the id with XX
  vi.mocked(createRecord).mockResolvedValue({ record: 'p', record_id: 'GBR-WR-2026-XX-000009', certificate_number: 'C1', pdf: 'ok' });
  const onDone = vi.fn();
  renderUi(<RecordCreateModal opened onClose={vi.fn()} onDone={onDone} />);
  await user.click(createButton());
  expect(createRecord).not.toHaveBeenCalled();
  await user.type(field('admin.records.field.holderName'), 'Aigerim');
  await user.type(field('admin.records.field.titleEn'), 'Push-ups');
  await user.click(createButton());
  expect(createRecord).not.toHaveBeenCalled();
  expect(screen.getByText(i18n.t('admin.records.createNeedsCategory'))).toBeInTheDocument();
  await pickCategory(user);
  await user.click(createButton());
  await waitFor(() => expect(createRecord).toHaveBeenCalledWith({ holder_name: 'Aigerim', title: { en: 'Push-ups' }, category_id: 'c1' }));
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ record_id: 'GBR-WR-2026-XX-000009' }));
});

test('a Russian title alone is not enough', async () => {
  const user = userEvent.setup();
  renderUi(<RecordCreateModal opened onClose={vi.fn()} onDone={vi.fn()} />);
  await user.type(field('admin.records.field.holderName'), 'Aigerim');
  await user.type(field('admin.records.field.titleRu'), 'Отжимания');
  await pickCategory(user);
  await user.click(createButton());
  expect(createRecord).not.toHaveBeenCalled();
  expect(screen.getByText(i18n.t('admin.records.createNeedsTitleEn'))).toBeInTheDocument();
});

test('toInput keeps only what was filled in', () => {
  const blank = {
    holder: ' A ', titleEn: ' T ', titleRu: '', summaryEn: '', summaryRu: '', country: '', category: 'c1', recordDate: '', dateText: '',
    location: '  ', result: '', photoPath: null,
  };
  expect(toInput(blank)).toEqual({ holder_name: 'A', title: { en: 'T' }, category_id: 'c1' });
  expect(toInput({ ...blank, country: 'KZ', location: 'Almaty' })).toEqual({
    holder_name: 'A', title: { en: 'T' }, category_id: 'c1', country_code: 'KZ', location: 'Almaty',
  });
});
