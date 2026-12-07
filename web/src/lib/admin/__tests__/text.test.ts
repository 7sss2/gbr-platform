import { cleanText, missingLangs, toText } from '../text';

test('toText keeps only string values of known languages', () => {
  expect(toText({ en: 'A', ru: 'Б', de: 'x', kk: 3 })).toEqual({ en: 'A', ru: 'Б' });
  expect(toText(null)).toEqual({});
  expect(toText('plain')).toEqual({});
});

test('cleanText trims and drops empty languages', () => {
  expect(cleanText({ en: '  Sport ', ru: ' ', kk: 'Спорт' })).toEqual({ en: 'Sport', kk: 'Спорт' });
});

test('missingLangs lists required languages without text', () => {
  expect(missingLangs({ en: 'x', ru: '  ' })).toEqual(['ru']);
  expect(missingLangs({ en: 'x', ru: 'y' })).toEqual([]);
});
