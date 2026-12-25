import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDataset, categoryColumn, numberColumn } from '@/data/column';
import { importFile } from '@/data/parse';
import { planProblem, readQuestion, describePlan } from '@/engine/ask';
import { computeFigure } from '@/engine/figure';
import { profileDataset } from '@/engine/profile';

const read = async (id: string) => {
  const bytes = readFileSync(`public/gallery/${id}.csv`);
  return profileDataset((await importFile(`${id}.csv`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {}, async () => {})).dataset);
};
const [orders, marathon, iris] = await Promise.all([read('shop-orders'), read('marathon'), read('iris')]);
const said = (q: string, profiles = orders) => {
  const { plan } = readQuestion(q, profiles);
  return plan && describePlan(plan);
};

describe('questions', () => {
  it.each([
    ['Which variables have the most missing values?', 'Missing values in every column'],
    ['How many ratings are missing?', 'Missing values in rating'],
    ['Show the distribution of quantity', 'How the values of quantity are spread'],
    ['Find unusual observations', 'Unusual values in every column'],
    ['Are there outliers in the delivery days?', 'Unusual values in delivery days'],
    ['Explain why this algorithm performed poorly', 'How the last trained model did, and why'],
    ['How good is my model?', 'How the last trained model did, and why'],
    ['What is the average rating?', 'Average of rating'],
    ['average rating by product', 'Average of rating for each product'],
    ['How many orders are there per product?', 'Number of rows for each product'],
    ['What is the total quantity for each product', 'Total of quantity for each product'],
    ['Which product has the highest rating?', 'Average of rating for each product'],
    ['Compare delivery days between products', 'Compare delivery days between the groups of product'],
    ['Is the rating higher for desk lamps or water bottle?', 'Compare rating between the groups of product'],
    ['median delivery days where quantity is more than 2', 'Median of delivery days, for rows where quantity is more than 2'],
    ['average rating of water bottle orders', 'Average of rating, for rows where product is Water bottle'],
    ['Does quantity affect rating?', 'How quantity and rating go together'],
    ['What influences the rating?', 'Which columns go with rating'],
    ['How has quantity developed over time?', 'quantity over date'],
    ['number of orders per month', 'Number of rows over date'],
    ['Are there duplicate rows?', 'Rows that repeat an earlier one'],
    ['What problems does this data have?', 'Everything the quality checks found'],
    ['Can we predict the delivery days?', 'Predict delivery days from the other columns'],
    ['avrage ratng by prodct', 'Compare rating between the groups of product'],
    ['delivery', 'How the values of delivery days are spread'],
  ])('%s', (question, meaning) => expect(said(question)).toBe(meaning));

  it('uses part of a column name only when it can mean one column', () => {
    expect(said('average finish by race', marathon)).toBe('Average of finish minutes for each race');
    expect(readQuestion('average petal by species', iris).plan?.column).toBeNull();
    expect(said('average petal width of setosa', iris)).toBe('Average of petal width, for rows where species is setosa');
  });

  it('admits what it did not use, and what it assumed', () => {
    expect(readQuestion('average rating by product on tuesdays in winter', orders).ignored).toEqual(['tuesdays', 'winter']);
    expect(readQuestion('Which product has the highest rating?', orders).assumed[0]).toMatch(/ranked by their average/);
    expect(readQuestion('distribution of quantity for water bottle', orders).ignored).toEqual(['product is Water bottle']);
    expect(readQuestion('Average rating by product', orders).ignored).toEqual([]);
  });

  it('refuses rather than guesses', () => {
    for (const q of ['', 'hello', 'write a poem', 'drop table users; --', '__proto__ constructor']) expect(readQuestion(q, orders).plan, q).toBeNull();
  });

  it('says what is still missing from a plan', () => {
    const { plan } = readQuestion('Compare the average values between categories', orders);
    expect(plan?.operation).toBe('compare');
    expect(planProblem(plan!, orders)).toBe('Choose a column with numbers.');
    expect(planProblem({ operation: 'relation', column: 'rating', other: 'rating', measure: 'mean', filters: [] }, orders)).toMatch(/two different/);
    expect(planProblem({ operation: 'figure', column: null, other: null, measure: 'count', filters: [] }, orders)).toBeNull();
  });
});

describe('figures', () => {
  const data = createDataset([numberColumn('v', [1, 2, null, 4, 10]), categoryColumn('g', ['a', 'a', 'a', 'b', null])]);
  const ask = (change: object) => computeFigure(data, { measure: 'mean', column: 'v', by: null, filters: [], ...change });
  it('leave missing values out, and say so', () => {
    expect(ask({})).toMatchObject({ value: 4.25, rows: 4, leftOut: 1, matching: 5 });
    expect(ask({ by: 'g' }).groups).toEqual([{ label: 'Missing', value: 10, rows: 1 }, { label: 'b', value: 4, rows: 1 }, { label: 'a', value: 1.5, rows: 2 }]);
  });
  it('apply conditions', () => {
    expect(ask({ measure: 'count', column: null, filters: [{ column: 'g', operator: 'equals', value: 'a' }] })).toMatchObject({ value: 3, total: 5 });
    expect(ask({ filters: [{ column: 'v', operator: 'greater', value: '100' }] }).value).toBeNull();
    expect([ask({ measure: 'median' }).value, ask({ measure: 'sum' }).value, ask({ measure: 'min' }).value, ask({ measure: 'max' }).value]).toEqual([3, 17, 1, 10]);
    expect(() => ask({ column: 'g' })).toThrow(/does not hold numbers/);
  });
});
