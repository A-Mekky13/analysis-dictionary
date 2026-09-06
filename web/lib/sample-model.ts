import type {
  Column,
  ModelLink,
  ModelSnapshot,
  ModelTable,
  TableKind,
} from '@/lib/model-types';

type SampleMeasure = {
  id?: string;
  name: string;
  expression: string;
  hidden?: boolean;
};

const commonColumns: Column[] = [
  { name: 'DateKey', dataType: 'Whole number' },
  { name: 'CompanyKey', dataType: 'Whole number', hidden: true },
  { name: 'LastUpdatedAt', dataType: 'Date/time' },
];

const table = (
  id: string,
  name: string,
  kind: TableKind,
  rowCount: number,
  sourceObject: string,
  measures: SampleMeasure[] = [],
  hidden = false,
): ModelTable => ({
  id,
  name,
  kind,
  hidden,
  rowCount,
  sourceObject,
  sourceKind: kind === 'calculated' ? 'CALCULATED' : 'SQL QUERY',
  processedAt: '2026-08-30T02:17:00Z',
  columns: [
    { name: `${name.replaceAll(' ', '')}Key`, dataType: 'Whole number' },
    ...commonColumns,
  ],
  measures: measures.map((measure, index) => ({
    id: measure.id ?? `${id}-measure-${index}`,
    name: measure.name,
    hidden: measure.hidden,
    daxPath: '',
    expression: measure.expression,
  })),
  partitions: [
    {
      name: 'Current',
      rowCount: Math.round(rowCount * 0.36),
      processedAt: '2026-08-30T02:17:00Z',
    },
    {
      name: 'History',
      rowCount: Math.round(rowCount * 0.64),
      processedAt: '2026-01-04T03:10:00Z',
    },
  ],
});

const revenueMeasures: SampleMeasure[] = [
  { name: 'Net Revenue', expression: 'SUM ( FactRevenue[NetAmount] )' },
  {
    name: 'Revenue YTD',
    expression: 'TOTALYTD ( [Net Revenue], DimDate[Date], "12/31" )',
  },
  {
    name: 'Revenue vs Plan %',
    expression: 'DIVIDE ( [Net Revenue] - [Revenue Plan], [Revenue Plan] )',
  },
];

export const sampleSnapshot: ModelSnapshot = {
  id: 'finance-revenue',
  name: 'Finance & Revenue',
  capturedAt: '2026-08-31T06:15:00Z',
  tables: [
    table(
      'fact-revenue',
      'Fact Revenue',
      'fact',
      28740132,
      'dax.factrevenue',
      revenueMeasures,
    ),
    table(
      'fact-plan',
      'Fact Revenue Plan',
      'fact',
      3184420,
      'dax.factrevenueplan',
      [
        {
          name: 'Revenue Plan',
          expression: 'SUM ( FactRevenuePlan[PlanAmount] )',
        },
      ],
    ),
    table('fact-orders', 'Fact Orders', 'fact', 16492083, 'dax.factorders', [
      {
        name: 'Order Count',
        expression: 'DISTINCTCOUNT ( FactOrders[OrderNumber] )',
      },
    ]),
    table('fact-cost', 'Fact Cost', 'fact', 10240834, 'dax.factcost'),
    table('dim-date', 'Date', 'dimension', 4018, 'dax.dimdate'),
    table('dim-company', 'Company', 'dimension', 81, 'dax.dimcompany'),
    table('dim-customer', 'Customer', 'dimension', 420193, 'dax.dimcustomer'),
    table('dim-product', 'Product', 'dimension', 16320, 'dax.dimproduct'),
    table('dim-region', 'Region', 'dimension', 128, 'dax.dimregion'),
    table(
      'dim-channel',
      'Sales Channel',
      'dimension',
      12,
      'dax.dimsaleschannel',
    ),
    table('dim-currency', 'Currency', 'dimension', 34, 'dax.dimcurrency'),
    table('dim-account', 'Account', 'dimension', 711, 'dax.dimaccount'),
    table('dim-scenario', 'Scenario', 'dimension', 6, 'dax.dimscenario'),
    table(
      'dim-salesperson',
      'Salesperson',
      'dimension',
      1841,
      'dax.dimsalesperson',
    ),
    table(
      'calc-time',
      'Time Intelligence',
      'calculated',
      12,
      'Time Intelligence',
    ),
    table('helper-kpi', 'KPI Selector', 'helper', 8, 'KPI Selector', [], true),
    table(
      'helper-period',
      'Period Selector',
      'helper',
      7,
      'Period Selector',
      [],
      true,
    ),
    table(
      'bridge-customer-region',
      'Customer Region Bridge',
      'helper',
      602144,
      'dax.bridgecustomerregion',
    ),
  ],
  links: [
    { source: 'fact-revenue', target: 'dim-date' },
    { source: 'fact-revenue', target: 'dim-company' },
    { source: 'fact-revenue', target: 'dim-customer' },
    { source: 'fact-revenue', target: 'dim-product' },
    { source: 'fact-revenue', target: 'dim-region' },
    { source: 'fact-revenue', target: 'dim-channel' },
    { source: 'fact-revenue', target: 'dim-currency' },
    { source: 'fact-revenue', target: 'dim-salesperson' },
    { source: 'fact-plan', target: 'dim-date' },
    { source: 'fact-plan', target: 'dim-company' },
    { source: 'fact-plan', target: 'dim-product' },
    { source: 'fact-plan', target: 'dim-scenario' },
    { source: 'fact-orders', target: 'dim-date' },
    { source: 'fact-orders', target: 'dim-customer' },
    { source: 'fact-orders', target: 'dim-product' },
    { source: 'fact-orders', target: 'dim-channel' },
    { source: 'fact-cost', target: 'dim-date' },
    { source: 'fact-cost', target: 'dim-account' },
    { source: 'fact-cost', target: 'dim-company' },
    { source: 'bridge-customer-region', target: 'dim-customer' },
    { source: 'bridge-customer-region', target: 'dim-region' },
  ],
};

const scaleKinds: TableKind[] = ['fact', 'dimension', 'helper', 'calculated'];

const createScaleTable = (index: number): ModelTable => {
  const kind = scaleKinds[index % scaleKinds.length];
  const group = String(Math.floor(index / 25) + 1).padStart(2, '0');
  const tableNumber = String(index + 1).padStart(3, '0');
  const name = `${kind === 'fact' ? 'Fact' : kind === 'dimension' ? 'Dim' : kind === 'helper' ? 'Bridge' : 'Calc'} ${group} ${tableNumber}`;
  return table(
    `scale-${tableNumber}`,
    name,
    kind,
    1200 + index * 7311,
    kind === 'calculated'
      ? name
      : `dax.${name.toLowerCase().replaceAll(' ', '_')}`,
    index % 11 === 0
      ? [
          {
            name: `Metric ${tableNumber}`,
            expression: `SUM ( '${name}'[Amount] )`,
          },
        ]
      : [],
    index % 37 === 0,
  );
};

const scaleTables = Array.from({ length: 410 }, (_, index) =>
  createScaleTable(index),
);
const scaleLinks: ModelLink[] = [];

for (let index = 0; index < scaleTables.length; index += 1) {
  if (index > 0)
    scaleLinks.push({
      source: scaleTables[index].id,
      target: scaleTables[Math.floor((index - 1) / 3)].id,
    });
  if (index > 30 && index % 3 === 0)
    scaleLinks.push({
      source: scaleTables[index].id,
      target: scaleTables[(index * 17) % index].id,
    });
}

export const scaleSnapshot: ModelSnapshot = {
  id: 'enterprise-scale-model',
  name: 'Enterprise Scale Model',
  capturedAt: '2026-08-31T06:18:00Z',
  tables: scaleTables,
  links: scaleLinks,
};

export const sampleSnapshots = [sampleSnapshot, scaleSnapshot];
