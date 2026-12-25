/** Rent depends on the city and rises with area; "mood" is unrelated; long stays have gaps in one city. */
export const flats = [
  'city,area,rent,listed,mood,stay',
  ...Array.from({ length: 400 }, (_, i) => {
    const wave = (k: number) => Math.sin(i * k) * 43758.5453 - Math.floor(Math.sin(i * k) * 43758.5453);
    const city = ['Paris', 'Lyon', 'Lille', 'Nice'][Math.floor(wave(12.9) * 4)]!;
    const area = 20 + 80 * wave(78.2);
    const rent = 200 + 11 * area + (city === 'Paris' ? 500 : 0) + 150 * wave(3.7);
    const day = new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10);
    return [city, area.toFixed(1), rent.toFixed(0), day, wave(5.1).toFixed(3), city === 'Lille' && wave(9.4) < 0.6 ? '' : (12 * wave(2.3)).toFixed(1)].join(',');
  }),
].join('\n');
