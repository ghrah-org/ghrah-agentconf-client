# SPDX-License-Identifier: Apache-2.0
"""显式选入局部检查关系的连接模块入口。"""

import asyncio
import os

from .__main__ import run

if __name__ == "__main__":
    os.umask(0o077)
    asyncio.run(run(inspect_formats=True))
