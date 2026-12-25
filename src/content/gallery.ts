import { analysisSchema, type AnalysisMethod } from '@/core/investigation';

export interface SampleDataset {
  id: string;
  title: string;
  category: string;
  rows: number;
  bytes: number;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  description: string;
  /** Null for data made up for practice. */
  source: { name: string; citation: string } | null;
  licence: string;
  dictionary: Record<string, string>;
  /** What to watch out for when drawing conclusions. */
  caution: string;
  questions: { question: string; hypothesis: string; start: ReturnType<typeof analysisSchema.parse> | null }[];
}

const ask = (question: string, hypothesis: string, start?: { method: AnalysisMethod; outcome: string; others?: string[]; curved?: boolean; gaps?: string }) => ({
  question,
  hypothesis,
  start: start ? analysisSchema.parse(start) : null,
});
const generated = { source: null, licence: 'CC0 (made by this project)' };
const packaged = 'Public domain, as stated by the statsmodels package that distributes it';

/** Built by scripts/build_gallery.py. Only data whose permissions are documented is included. */
export const gallery: SampleDataset[] = [
  {
    id: 'doctor-visits', title: 'Doctor visits and insurance', category: 'Healthcare', rows: 20190, bytes: 498114, difficulty: 'Intermediate',
    description: 'Yearly doctor visits of people assigned to insurance plans with different shares to pay themselves, from a large US experiment in the 1970s.',
    source: { name: 'RAND Health Insurance Experiment', citation: 'Used in Cameron and Trivedi, Microeconometrics (2005). Distributed with statsmodels.' },
    licence: packaged,
    dictionary: {
      'doctor visits': 'Outpatient visits to a doctor in one year', 'coinsurance percent': 'Share of the cost paid by the patient', 'deductible plan': 'Whether the plan had an individual deductible',
      'physical limitation': '1 if the person has a physical limitation; fractions are estimates made by the original authors', 'chronic diseases': 'Index of chronic diseases', 'self-rated health': "The person's own rating",
    },
    caution: 'The same person appears in several years, so rows are not fully independent and p-values are too small.',
    questions: [
      ask('Do people visit the doctor less when they pay more?', 'Visits fall as the share paid by the patient rises.', { method: 'spearman', outcome: 'doctor visits', others: ['coinsurance percent'] }),
      ask('Does self-rated health relate to visits?', 'People who rate their health as poor visit more often.', { method: 'kruskal-wallis', outcome: 'doctor visits', others: ['self-rated health'] }),
    ],
  },
  {
    id: 'co2', title: 'Carbon dioxide at Mauna Loa', category: 'Environment', rows: 2284, bytes: 38546, difficulty: 'Beginner',
    description: 'Weekly concentration of carbon dioxide in the air from 1958 to 2001, with a clear yearly season and some missing weeks.',
    source: { name: 'Scripps Institution of Oceanography, via CDIAC', citation: 'Keeling and Whorf (2004), Atmospheric CO2 concentrations from flask air samples. Distributed with statsmodels.' },
    licence: packaged,
    dictionary: { date: 'Week of the sample', 'co2 ppm': 'Concentration in parts per million' },
    caution: 'Neighbouring weeks are alike, so ordinary tests exaggerate certainty. Use the time view.',
    questions: [ask('How fast is the concentration rising?', 'It rises every decade, and faster in later ones.'), ask('Is there a yearly cycle?', 'Values peak in spring and are lowest in autumn.')],
  },
  {
    id: 'nile', title: 'Flow of the Nile', category: 'Environment', rows: 100, bytes: 1540, difficulty: 'Beginner',
    description: 'Yearly flow of the river Nile at Aswan from 1871 to 1970. A classic example of a sudden, lasting change.',
    source: { name: 'Cobb (1978)', citation: 'The Problem of the Nile, Biometrika 65(2). Distributed with statsmodels.' },
    licence: packaged,
    dictionary: { year: 'First day of the year of measurement', flow: 'Yearly volume in 100 million cubic metres' },
    caution: 'One hundred values are enough to see a change, but not to say what caused it.',
    questions: [ask('Did the flow change suddenly?', 'The average flow dropped around the end of the 1890s.')],
  },
  {
    id: 'tutoring', title: 'Does tutoring work?', category: 'Education', rows: 900, bytes: 16057, difficulty: 'Intermediate',
    description: 'Exam scores of invented students with and without tutoring. The first comparison you make will mislead you.',
    ...generated,
    dictionary: { 'prior level': 'Level before the course', tutoring: 'Whether the student had tutoring', 'sleepless nights': 'Poor nights in the past month', 'exam score': 'Points out of 100' },
    caution: 'Invented data. It shows how a third column can reverse a comparison.',
    questions: [
      ask('Do tutored students score higher?', 'Tutoring goes with higher scores.', { method: 'welch-t', outcome: 'exam score', others: ['tutoring'] }),
      ask('Who gets tutoring?', 'Weaker students take tutoring more often.', { method: 'chi-square', outcome: 'tutoring', others: ['prior level'] }),
    ],
  },
  {
    id: 'us-economy', title: 'US economy, 1959 to 2009', category: 'Finance', rows: 203, bytes: 11653, difficulty: 'Advanced',
    description: 'Quarterly output, spending, prices, interest rate and unemployment in the United States.',
    source: { name: 'Federal Reserve Bank of St. Louis and Bureau of Labor Statistics', citation: 'Compiled by the authors of statsmodels.' },
    licence: packaged,
    dictionary: {
      quarter: 'First day of the quarter', gdp: 'Real output, billions of 2005 dollars', consumption: 'Real personal spending', investment: 'Real private investment',
      'consumer prices': 'Price index, 1982 to 1984 = 100', 'interest rate': 'Three-month treasury bill, %', unemployment: '% of the labour force', inflation: 'Yearly rate, %',
    },
    caution: 'Series that both grow over time look related even when they are not. Compare changes rather than levels.',
    questions: [ask('Is high unemployment tied to low inflation?', 'Inflation is lower when unemployment is higher.', { method: 'spearman', outcome: 'inflation', others: ['unemployment'] }), ask('Can output be forecast?', 'A trend forecast does better than repeating the last value.')],
  },
  {
    id: 'electricity', title: 'Two years of electricity', category: 'Energy', rows: 723, bytes: 14889, difficulty: 'Intermediate',
    description: 'Daily electricity use of an invented household, with seasons, faulty readings, missing days and one lasting change.',
    ...generated,
    dictionary: { date: 'Day', kwh: 'Electricity used, in kilowatt-hours', 'outdoor temperature': 'Average of the day, °C' },
    caution: 'Invented data with faults added on purpose.',
    questions: [ask('Does use follow the temperature?', 'Colder days use more.', { method: 'spearman', outcome: 'kwh', others: ['outdoor temperature'] }), ask('When did use change for good?', 'Use dropped to a lower level at some point in 2025.')],
  },
  {
    id: 'travel-choice', title: 'How people travel', category: 'Transportation', rows: 210, bytes: 4079, difficulty: 'Intermediate',
    description: 'The way 210 travellers in Australia chose to go between cities, with time, cost and income.',
    source: { name: 'Greene and Hensher (1997)', citation: 'Multinomial logit and discrete choice models. Distributed with statsmodels.' },
    licence: packaged,
    dictionary: { mode: 'Chosen way to travel', 'waiting time': 'Minutes at the terminal, 0 by car', cost: 'Cost in the vehicle, dollars', 'travel time': 'Minutes in the vehicle', 'household income': 'Thousands of dollars', 'group size': 'People travelling together' },
    caution: 'Only the chosen option is shown. The original survey sampled some modes more than others.',
    questions: [ask('Does income relate to the mode?', 'People who fly have higher incomes.', { method: 'kruskal-wallis', outcome: 'household income', others: ['mode'] }), ask('Can the mode be predicted?', 'Time and cost are enough to predict most choices.')],
  },
  {
    id: 'shop-orders', title: 'Untidy shop orders', category: 'Retail', rows: 615, bytes: 28316, difficulty: 'Beginner',
    description: 'Orders of an invented shop with repeated rows, mixed spellings, gaps, text among the prices and impossible quantities.',
    ...generated,
    dictionary: { order: 'Order number', date: 'Day of the order', product: 'Product name', city: 'Delivery city', quantity: 'Units ordered', price: 'Price per unit in euros', 'delivery days': 'Days until delivery', rating: 'Stars from 1 to 5' },
    caution: 'Invented data with faults added on purpose.',
    questions: [ask('Do slow deliveries get lower ratings?', 'Ratings fall as delivery takes longer.', { method: 'spearman', outcome: 'rating', others: ['delivery days'] }), ask('Which cities wait longest?', 'Paris is served faster than other cities.', { method: 'kruskal-wallis', outcome: 'delivery days', others: ['city'] })],
  },
  {
    id: 'marathon', title: 'Marathon finish times', category: 'Sports', rows: 1200, bytes: 32470, difficulty: 'Beginner',
    description: 'Training, age, temperature and finish time of invented runners. Good for a first prediction model.',
    ...generated,
    dictionary: { 'shirt number': 'Number on the shirt', age: 'Years', race: "Women's or men's race", 'weekly km': 'Usual training per week', temperature: '°C at the start', 'finish minutes': 'Finish time in minutes' },
    caution: 'Invented data. Real finish times depend on much more.',
    questions: [ask('How does finish time change with training?', 'More training goes with faster times.', { method: 'spearman', outcome: 'finish minutes', others: ['weekly km'] }), ask('At what age are runners fastest?', 'Times follow a curve with age.', { method: 'regression', outcome: 'finish minutes', others: ['age', 'weekly km', 'temperature'], curved: true })],
  },
  {
    id: 'voters-1996', title: 'Voters in 1996', category: 'Social sciences', rows: 944, bytes: 48305, difficulty: 'Intermediate',
    description: 'Party, age, education and vote of people interviewed before the US presidential election of 1996.',
    source: { name: 'American National Election Studies', citation: 'electionstudies.org. Distributed with statsmodels.' },
    licence: packaged,
    dictionary: { 'town population': 'Residents of the home town', 'tv news days': 'Days per week watching TV news', party: 'Party identification', age: 'Years', education: 'Highest level reached', 'income bracket': 'Rank of the income bracket, 1 lowest to 24 highest', vote: 'Expected vote' },
    caution: 'A survey of one year. It describes the people asked, and says nothing about later elections.',
    questions: [ask('Is age related to the vote?', 'Older people were more likely to choose Dole.', { method: 'welch-t', outcome: 'age', others: ['vote'] }), ask('Is education related to the vote?', 'The vote differs between levels of education.', { method: 'chi-square', outcome: 'vote', others: ['education'] })],
  },
  {
    id: 'us-states-2009', title: 'Crime and living conditions by US state', category: 'Social sciences', rows: 51, bytes: 2386, difficulty: 'Advanced',
    description: 'Crime rates, schooling, poverty and family types for the 50 states and the District of Columbia in 2009.',
    source: { name: 'American Statistical Abstracts and Census Bureau', citation: 'Compiled by the authors of statsmodels.' },
    licence: packaged,
    dictionary: { state: 'State', 'violent crime': 'Per 100,000 people', murder: 'Per 100,000 people', 'high school': '% who finished high school', poverty: '% below the poverty line', 'single parent': '% of families with one parent', white: '% one race, white only', urban: '% living in urbanised areas' },
    caution: 'These are averages of whole states. They say nothing about individual people, and one unusual row can dominate.',
    questions: [ask('Which conditions go with more murders?', 'Several conditions overlap, so their separate effects are hard to tell apart.', { method: 'regression', outcome: 'murder', others: ['poverty', 'high school', 'single parent', 'urban'] })],
  },
  {
    id: 'server-traffic', title: 'Server requests', category: 'Technology', rows: 1000, bytes: 15385, difficulty: 'Advanced',
    description: 'Size, delay and processor use of invented requests. Groups are hidden in it, and so are a few odd requests.',
    ...generated,
    dictionary: { 'response kb': 'Size of the answer', 'latency ms': 'Time to answer', 'cpu percent': 'Processor use' },
    caution: 'Invented data. The groups are not labelled, as is usual in practice.',
    questions: [ask('Are there different kinds of request?', 'The requests form a small number of separate groups.'), ask('Which requests are odd?', 'Some requests combine values in a way that no group does.')],
  },
  {
    id: 'iris', title: 'Iris flowers', category: 'Nature', rows: 150, bytes: 3858, difficulty: 'Beginner',
    description: 'Measurements of three species of iris. The best-known small dataset for telling groups apart.',
    source: { name: 'Fisher (1936), UCI Machine Learning Repository', citation: 'The use of multiple measurements in taxonomic problems. doi.org/10.24432/C56C76. Copy distributed with scikit-learn, which corrects two values.' },
    licence: 'CC BY 4.0',
    dictionary: { 'sepal length': 'cm', 'sepal width': 'cm', 'petal length': 'cm', 'petal width': 'cm', species: 'Species of iris' },
    caution: 'Small and unusually clean. Models that do well here may not do well on real problems.',
    questions: [ask('Do species differ in petal length?', 'Petal length differs between species.', { method: 'welch-anova', outcome: 'petal length', others: ['species'] }), ask('Are long sepals also wide?', 'The answer changes when species is held constant.', { method: 'spearman', outcome: 'sepal width', others: ['sepal length'] })],
  },
];
