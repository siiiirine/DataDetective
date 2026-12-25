import { z } from 'zod';

// By default zod checks whether eval works, which the security policy blocks and Firefox reports as a violation.
z.config({ jitless: true });

export { z };
