# SPDX-License-Identifier: Apache-2.0
"""受管端点发现、按代接纳与只读检查入口。"""

import asyncio
import os

from .__main__ import run

if __name__ == "__main__":
    os.umask(0o077)
    asyncio.run(run(inspect_formats=True))
