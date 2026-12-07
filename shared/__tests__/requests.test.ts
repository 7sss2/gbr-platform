import { guardianRole, mailtoHref, REQUEST_STATUSES, splitFullName, telHref, validateRequest, type RequestForm } from '../requests';

const ok: RequestForm = {
  firstName: 'Акижан',
  lastName: 'Ахметов',
  age: '35',
  phone: '+7 (701) 123-45-67',
  email: 'a@example.com',
  description: 'x'.repeat(20),
  guardianName: '',
  guardianPhone: '',
  guardianConsent: false,
};
const v = (over: Partial<RequestForm>) => validateRequest({ ...ok, ...over });

describe('validateRequest', () => {
  it('accepts a complete form', () => expect(v({})).toEqual({}));

  it('requires every field', () => {
    const e = validateRequest({ ...ok, firstName: ' ', lastName: '', age: '', phone: '', email: '', description: '   ' });
    expect(e).toEqual({
      firstName: 'required', lastName: 'required', age: 'required', phone: 'required', email: 'required', description: 'required',
    });
  });

  it('names are 1-100 chars after trim', () => {
    expect(v({ firstName: 'a'.repeat(100) })).toEqual({});
    expect(v({ firstName: 'a'.repeat(101) }).firstName).toBe('tooLong');
    expect(v({ lastName: 'a'.repeat(101) }).lastName).toBe('tooLong');
  });

  it.each([['0', 'invalid'], ['1', undefined], ['120', undefined], ['121', 'invalid'], ['12a', 'invalid'], ['1.5', 'invalid']])(
    'age %s', (age, want) => expect(v({ age }).age).toBe(want),
  );

  it.each([[19, 'tooShort'], [20, undefined], [2000, undefined], [2001, 'tooLong']])('description of %i chars', (n, want) =>
    expect(v({ description: 'x'.repeat(n) }).description).toBe(want));

  it('description length counts after trim', () => expect(v({ description: `  ${'x'.repeat(19)}  ` }).description).toBe('tooShort'));

  it('phone', () => {
    expect(v({ phone: '+7 (701) 123-45-67' }).phone).toBeUndefined();
    expect(v({ phone: '12-34' }).phone).toBe('invalid');
    expect(v({ phone: '+7 701 abc 4567' }).phone).toBe('invalid');
    expect(v({ phone: '+ - ( ) + - ( )' }).phone).toBe('invalid');
    expect(v({ phone: '1'.repeat(21) }).phone).toBe('invalid');
  });

  it('email', () => {
    expect(v({ email: 'no-at.example.com' }).email).toBe('invalid');
    expect(v({ email: 'a@b' }).email).toBe('invalid');
    expect(v({ email: 'a b@c.com' }).email).toBe('invalid');
    expect(v({ email: ` ${ok.email} ` }).email).toBeUndefined();
  });
});

describe('guardian', () => {
  const guardian = { guardianName: 'Дана Ахметова', guardianPhone: '+7 701 111 11 11', guardianConsent: true };

  it.each([['13', 'submitsForChild'], ['1', 'submitsForChild'], ['14', 'consents'], ['17', 'consents'], ['18', 'none'], ['', 'none'], ['abc', 'none']])(
    'age %s -> %s', (age, want) => expect(guardianRole(age)).toBe(want));

  it('an adult needs no guardian', () => expect(v({ age: '18' })).toEqual({}));

  it('a minor needs the guardian name, phone and consent', () =>
    expect(v({ age: '15' })).toEqual({ guardianName: 'required', guardianPhone: 'required', guardianConsent: 'required' }));

  it('a minor with a guardian passes', () => expect(v({ age: '9', ...guardian })).toEqual({}));

  it('guardian fields are checked like the applicant ones', () => {
    expect(v({ age: '15', ...guardian, guardianName: 'a'.repeat(101) }).guardianName).toBe('tooLong');
    expect(v({ age: '15', ...guardian, guardianPhone: '12-34' }).guardianPhone).toBe('invalid');
  });
});

describe('splitFullName', () => {
  it('splits first word / rest', () =>
    expect(splitFullName('Акижан Серикович Ахметов')).toEqual({ firstName: 'Акижан', lastName: 'Серикович Ахметов' }));
  it('single word', () => expect(splitFullName(' Акижан ')).toEqual({ firstName: 'Акижан', lastName: '' }));
  it('null', () => expect(splitFullName(null)).toEqual({ firstName: '', lastName: '' }));
});

it('statuses are in display order', () => expect(REQUEST_STATUSES).toEqual(['unseen', 'in_review', 'accepted', 'rejected']));

describe('telHref', () => {
  it('keeps digits and a leading +', () => expect(telHref(' +7 (701) 123-45-67 ')).toBe('tel:+77011234567'));
  it('drops a + that is not leading and anything else', () => expect(telHref('8 701;ext=1+2')).toBe('tel:870112'));
});

describe('mailtoHref', () => {
  it('leaves a plain address readable', () => expect(mailtoHref('aidar@test.kz')).toBe('mailto:aidar@test.kz'));
  it('encodes characters that would add headers', () =>
    expect(mailtoHref('a?cc=x@evil.com&bcc=y@z.kz')).toBe('mailto:a%3Fcc%3Dx%40evil.com%26bcc%3Dy@z.kz'));
  it('encodes an address without @', () => expect(mailtoHref('a?b')).toBe('mailto:a%3Fb'));
});
