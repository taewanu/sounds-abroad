import { dispatchCrawl } from './dispatch';

interface Env {
  GITHUB_TOKEN: string;
}

const worker = {
  async scheduled(controller: { scheduledTime: number }, env: Env): Promise<void> {
    await dispatchCrawl(env.GITHUB_TOKEN, controller.scheduledTime);
  },
};

export default worker;
