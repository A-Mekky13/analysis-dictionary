import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDax } from '../lib/dax-format.ts';

test('short expressions stay on one line, with whitespace tidied', () => {
  assert.equal(formatDax("  SUM ( 'Fact Billing'[Total_Amount] )  "), "SUM ('Fact Billing'[Total_Amount])");
  assert.equal(formatDax('DIVIDE([A],[B])'), 'DIVIDE([A], [B])');
});

test('long calls put each argument on its own indented line, nesting as needed', () => {
  const code =
    "IF (ISFILTERED('Dim Currency'[Currency Name]) , IF((SUMX('Fact Billing','Fact Billing'[Total_Amount] / [Conversion Rate]))=BLANK(),BLANK(),(SUMX('Fact Billing','Fact Billing'[Total_Amount] / [Conversion Rate]))),IF ((SUM('Fact Billing'[Total_Amount]))=BLANK(),BLANK(),(SUM('Fact Billing'[Total_Amount]))))";
  assert.equal(
    formatDax(code),
    [
      'IF (',
      "    ISFILTERED('Dim Currency'[Currency Name]),",
      '    IF(',
      "        (SUMX('Fact Billing', 'Fact Billing'[Total_Amount] / [Conversion Rate]))=BLANK(),",
      '        BLANK(),',
      "        (SUMX('Fact Billing', 'Fact Billing'[Total_Amount] / [Conversion Rate]))",
      '    ),',
      '    IF (',
      "        (SUM('Fact Billing'[Total_Amount]))=BLANK(),",
      '        BLANK(),',
      "        (SUM('Fact Billing'[Total_Amount]))",
      '    )',
      ')',
    ].join('\n'),
  );
});

test('a lone parenthesised expression wraps only its contents', () => {
  assert.equal(
    formatDax("(SUMX('Fact Billing Lines', 'Fact Billing Lines'[Total_Amount] * 2) + 1)", 40),
    ['(SUMX(', "    'Fact Billing Lines',", "    'Fact Billing Lines'[Total_Amount] * 2", ') + 1)'].join('\n'),
  );
});

test('VAR starts a new line; RETURN sits alone with its expression indented beneath', () => {
  assert.equal(
    formatDax('VAR a = [Revenue] VAR b = [Cost] RETURN DIVIDE(a - b, a)'),
    'VAR a = [Revenue]\nVAR b = [Cost]\nRETURN\n    DIVIDE(a - b, a)',
  );
  assert.equal(
    formatDax("VAR m = MIN(D[Key]) RETURN CALCULATE([Cases], 'Fact Billing'[DateKey] >= m, ALL(D))", 40),
    ['VAR m = MIN(D[Key])', 'RETURN', '    CALCULATE(', '        [Cases],', "        'Fact Billing'[DateKey] >= m,", '        ALL(D)', '    )'].join('\n'),
  );
});

test('commas and parentheses inside strings and names are not treated as structure', () => {
  assert.equal(formatDax('CONCATENATE("a, (b", [Sales, (Net)])'), 'CONCATENATE("a, (b", [Sales, (Net)])');
});

test('existing line breaks are ignored, so a stray break does not stop the layout', () => {
  assert.equal(formatDax('CALCULATE(\n  [Sales],\n  ALL(Dates)\n)'), 'CALCULATE([Sales], ALL(Dates))');
});

test('long {…} lists put one item per line', () => {
  assert.equal(
    formatDax(`FILTER('Dim Doctor', NOT('Dim Doctor'[Specialty] IN {"Dental Services","Dermatology",\n "Nutrition","Physiotherapy"}))`, 60),
    [
      'FILTER(',
      "    'Dim Doctor',",
      "    NOT('Dim Doctor'[Specialty] IN {",
      '        "Dental Services",',
      '        "Dermatology",',
      '        "Nutrition",',
      '        "Physiotherapy"',
      '    })',
      ')',
    ].join('\n'),
  );
});

test('a line comment always ends its line, and a following comma moves before it', () => {
  assert.equal(formatDax('SUM(T[A]) -- total'), 'SUM(T[A]) -- total');
  assert.equal(
    formatDax('IF([A] > 0, -- positive\n [A] -- keep\n, BLANK())', 20),
    ['IF(', '    [A] > 0,', '    -- positive', '    [A], -- keep', '    BLANK()', ')'].join('\n'),
  );
  assert.equal(formatDax('VAR x = 1 // one\nRETURN x'), 'VAR x = 1 // one\nRETURN\n    x');
  // Commented-out lines at the end of an argument: the comma goes before all of them.
  assert.equal(
    formatDax('CALCULATE([Revenue], T[Name] IN {"Inpatient"}\n//,"ICU"\n//,"CCU"}\n, ALL(T))', 30),
    ['CALCULATE(', '    [Revenue],', '    T[Name] IN {"Inpatient"}, //,"ICU"', '    //,"CCU"}', '    ALL(T)', ')'].join('\n'),
  );
  assert.equal(formatDax('(SUMX(Sales, Sales[Qty] * Sales[Price]) -- revenue\n)', 20), '(SUMX(\n    Sales,\n    Sales[Qty] * Sales[Price]\n) -- revenue\n)');
});

test('comment markers inside strings or names are not comments, and unbalanced brackets are left as written', () => {
  assert.equal(formatDax('[Ratio -- not a comment] - [B]'), '[Ratio -- not a comment] - [B]');
  assert.equal(formatDax('"a -- b" & "c"'), '"a -- b" & "c"');
  assert.equal(formatDax('SUM(T[A]'), 'SUM(T[A]');
  assert.equal(formatDax('SUM(T[A]}'), 'SUM(T[A]}');
});
