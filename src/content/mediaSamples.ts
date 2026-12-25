export interface MediaSample {
  id: string;
  file: string;
  title: string;
  kind: 'Images' | 'Signals';
  items: number;
  bytes: number;
  picture: string | null;
  description: string;
  source: string;
  licence: string;
}

/** Built by scripts/build_media_samples.py. */
export const mediaSamples: MediaSample[] = [
  {
    id: 'signs', file: 'signs.zip', title: 'Road signs with hidden faults', kind: 'Images', items: 530, bytes: 1_813_573, picture: 'signs.jpg',
    description: 'Drawn road signs in five classes, divided into train and test. Copies, wrong labels, a damaged file and a blank image are hidden among them.',
    source: 'Drawn by a script in this project.', licence: 'CC0 (made by this project)',
  },
  {
    id: 'digits', file: 'digits.npz', title: 'Handwritten digits', kind: 'Images', items: 1797, bytes: 46_460, picture: 'digits.png',
    description: 'Real digits written by 13 people, as grey images of 8 × 8 pixels in NumPy arrays.',
    source: 'Alpaydin and Kaynak (1998), Optical Recognition of Handwritten Digits, UCI Machine Learning Repository. Test part, distributed with scikit-learn.', licence: 'CC BY 4.0',
  },
  {
    id: 'gestures', file: 'gestures.npz', title: 'Hand gestures from a motion sensor', kind: 'Signals', items: 480, bytes: 680_428, picture: null,
    description: 'Four gestures recorded as acceleration in three directions, 128 steps each. Some labels, gaps and copies need attention.',
    source: 'Simulated by a script in this project.', licence: 'CC0 (made by this project)',
  },
];
