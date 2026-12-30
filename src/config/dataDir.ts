import * as os from 'node:os';
import * as path from 'node:path';

/** What UnIntelliJ keeps outside VS Code, shared by every window. UNINTELLIJ_DATA_DIR moves it (test instances). */
export const DATA_DIR = process.env.UNINTELLIJ_DATA_DIR ?? path.join(os.homedir(), '.unintellij');
