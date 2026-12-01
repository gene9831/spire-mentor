const prefix = 'spire-run-seat:';

export class RoomConnection {
  constructor({fetch, storage, onChange}) {
    this.fetch = fetch;
    this.storage = storage;
    this.onChange = onChange;
    this.room = null;
    this.token = null;
    this.code = null;
  }

  async request(path, method, body, extraHeaders = {}) {
    const headers = {'Content-Type': 'application/json', ...extraHeaders};
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    const response = await this.fetch('/api/rooms' + path, {
      method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body),
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error('房间服务暂时无法连接'); }
    if (!response.ok) {
      const error = new Error(result.error || '房间请求失败');
      error.status = response.status;
      throw error;
    }
    return result;
  }

  adopt(snapshot) {
    if (snapshot.code !== this.code || (this.room && snapshot.revision <= this.room.revision)) return;
    this.room = snapshot;
    this.onChange(snapshot);
  }

  async enter(code, seed, requestId) {
    const result = await this.request(code ? '/' + encodeURIComponent(code) + '/join' : '', 'POST',
      code ? {} : seed ? {seed} : {}, {'Idempotency-Key': requestId});
    this.code = result.code;
    this.token = result.token;
    this.storage.setItem(prefix + this.code, this.token);
    this.adopt(result);
    return result;
  }

  async restore(code) {
    this.code = code;
    this.token = this.storage.getItem(prefix + code);
    if (this.token) await this.poll();
    return this.room;
  }

  async poll() {
    if (!this.code || !this.token) return;
    try { this.adopt(await this.request('/' + this.code, 'GET')); }
    catch (error) {
      if (error.status === 403 || error.status === 404) {
        this.storage.removeItem(prefix + this.code);
        this.token = null;
        this.room = null;
        this.onChange(null);
      }
      throw error;
    }
  }

  async act(action, args) {
    const {code, sequence, epoch} = this.room;
    try {
      const result = await this.request('/' + code + '/actions', 'POST', {action, args, epoch, sequence});
      this.adopt(result);
      return result.step;
    } catch (error) {
      if (error.status === 409) await this.poll();
      throw error;
    }
  }
}
